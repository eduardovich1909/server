package main

import (
	"context"
	"fmt"
	"net/http"
	"runtime"
	"syscall"
	"time"
	"unsafe"
)

var user = syscall.NewLazyDLL("user32.dll")
var gdi = syscall.NewLazyDLL("gdi32.dll")
var call = func(d *syscall.LazyDLL, n string) *syscall.LazyProc { return d.NewProc(n) }
var (
	def        = call(user, "DefWindowProcW")
	begin      = call(user, "BeginPaint")
	end        = call(user, "EndPaint")
	fill       = call(user, "FillRect")
	draw       = call(user, "DrawTextW")
	invalidate = call(user, "InvalidateRect")
	post       = call(user, "PostMessageW")
	toClient   = call(user, "ScreenToClient")
	brush      = call(gdi, "CreateSolidBrush")
	del        = call(gdi, "DeleteObject")
	selectG    = call(gdi, "SelectObject")
	colorText  = call(gdi, "SetTextColor")
	bk         = call(gdi, "SetBkMode")
)

type pt struct{ X, Y int32 }
type box struct{ L, T, R, B int32 }
type paint struct {
	DC              uintptr
	Erase           int32
	Rect            box
	Restore, Update int32
	Reserved        [32]byte
}
type msg struct {
	HWND    uintptr
	Message uint32
	W, L    uintptr
	Time    uint32
	Point   pt
	Private uint32
}
type windowClass struct {
	Size, Style                        uint32
	Proc                               uintptr
	ClsExtra, WndExtra                 int32
	Instance, Icon, Cursor, Background uintptr
	Menu, Class                        *uint16
	SmallIcon                          uintptr
}
type reply struct {
	S   snapshot
	Err error
}

var face = utf16("Segoe UI")
var title = utf16("Regal RP — разработка")
var class = utf16("RegalRPProgressWidget")
var answer = make(chan reply, 1)
var data snapshot
var offline = true
var updating bool
var lastRequest time.Time
var cancel context.CancelFunc
var baseFont, largeFont, smallFont uintptr
var dark = rgb(16, 16, 20)
var panel = rgb(26, 26, 34)
var edge = rgb(49, 54, 67)
var fg = rgb(255, 255, 255)
var dim = rgb(161, 161, 170)
var red = rgb(255, 48, 79)
var redText = rgb(255, 133, 151)
var green = rgb(114, 223, 160)
var yellow = rgb(249, 202, 112)

func rgb(r, g, b uintptr) uintptr { return r | g<<8 | b<<16 }
func utf16(s string) *uint16      { p, _ := syscall.UTF16PtrFromString(s); return p }
func font(height, weight uintptr) uintptr {
	p, _, _ := call(gdi, "CreateFontW").Call(height, 0, 0, 0, weight, 0, 0, 0, 1, 0, 0, 5, 0, uintptr(unsafe.Pointer(face)))
	return p
}
func rect(dc uintptr, r box, c uintptr) {
	b, _, _ := brush.Call(c)
	if b == 0 {
		return
	}
	fill.Call(dc, uintptr(unsafe.Pointer(&r)), b)
	del.Call(b)
}
func label(dc uintptr, text string, r box, c, f uintptr) {
	p := utf16(text)
	if p == nil {
		return
	}
	old, _, _ := selectG.Call(dc, f)
	bk.Call(dc, 1)
	colorText.Call(dc, c)
	draw.Call(dc, uintptr(unsafe.Pointer(p)), ^uintptr(0), uintptr(unsafe.Pointer(&r)), 0x20|4|0x8000|0x800)
	if old != 0 {
		selectG.Call(dc, old)
	}
}
func button(dc uintptr, s string, r box) {
	rect(dc, r, edge)
	rect(dc, box{r.L + 1, r.T + 1, r.R - 1, r.B - 1}, panel)
	label(dc, s, box{r.L + 9, r.T, r.R - 6, r.B}, fg, smallFont)
}
func redraw(hwnd uintptr) { invalidate.Call(hwnd, 0, 0) }

func render(hwnd uintptr) {
	var p paint
	dc, _, _ := begin.Call(hwnd, uintptr(unsafe.Pointer(&p)))
	defer end.Call(hwnd, uintptr(unsafe.Pointer(&p)))
	if dc == 0 {
		return
	}
	rect(dc, box{0, 0, 380, 242}, edge)
	rect(dc, box{1, 1, 379, 241}, dark)
	rect(dc, box{16, 13, 20, 31}, red)
	label(dc, "REGAL RP", box{28, 8, 157, 33}, fg, baseFont)
	label(dc, "ХОД РАЗРАБОТКИ", box{124, 10, 326, 32}, dim, smallFont)
	button(dc, "×", box{338, 8, 363, 33})
	rect(dc, box{16, 43, 364, 130}, panel)
	label(dc, "ВЕТКА MAIN", box{26, 44, 352, 67}, dim, smallFont)
	sha, titleText := "—", "Данные ещё не получены"
	if validSHA.MatchString(data.SHA) {
		sha = data.SHA[:8]
		titleText = data.Message
		if titleText == "" {
			titleText = "Без сообщения"
		}
	}
	label(dc, sha, box{26, 64, 352, 98}, fg, largeFont)
	label(dc, titleText, box{26, 98, 352, 124}, dim, baseFont)
	ci, tone := "CI: нет данных", dim
	switch data.CI {
	case "success":
		ci, tone = "CI: успешно", green
	case "pending":
		ci, tone = "CI: выполняется", yellow
	case "failed":
		ci, tone = "CI: ошибка", redText
	}
	if offline {
		tone = dim
	}
	prs := "PR: —"
	if data.SHA != "" && data.PRs >= 0 {
		prs = fmt.Sprintf("PR открыто: %d", data.PRs)
	}
	label(dc, ci, box{16, 139, 220, 168}, tone, baseFont)
	label(dc, prs, box{242, 139, 365, 168}, fg, baseFont)
	button(dc, "Обновить (R)", box{16, 176, 139, 207})
	button(dc, "GitHub (G)", box{147, 176, 254, 207})
	footer := "Ожидание GitHub"
	if data.SHA != "" {
		footer = "GitHub · " + data.Seen.Local().Format("02.01 15:04")
		if offline {
			footer = "Кэш / офлайн · " + data.Seen.Local().Format("02.01 15:04")
		} else if data.Partial {
			footer = "Данные частичные · " + data.Seen.Local().Format("02.01 15:04")
		}
	}
	if updating {
		footer = "Обновление данных GitHub…"
	}
	if !updating && offline && data.SHA == "" {
		footer = "GitHub недоступен · сохранённых данных нет"
	}
	label(dc, footer, box{16, 211, 364, 232}, dim, smallFont)
}

func refresh(hwnd uintptr) {
	if updating || time.Since(lastRequest) < 2*time.Minute {
		return
	}
	updating = true
	lastRequest = time.Now()
	redraw(hwnd)
	ctx, stop := context.WithTimeout(context.Background(), 20*time.Second)
	cancel = stop
	go func() {
		defer stop()
		client := &http.Client{Timeout: 7 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
		progress, e := readProgress(ctx, client)
		if e == nil {
			putCache(progress)
		}
		answer <- reply{progress, e}
		post.Call(hwnd, 0x8001, 0, 0)
	}()
}
func open(link string) {
	operation, target := utf16("open"), utf16(link)
	call(syscall.NewLazyDLL("shell32.dll"), "ShellExecuteW").Call(0, uintptr(unsafe.Pointer(operation)), uintptr(unsafe.Pointer(target)), 0, 0, 1)
}
func coords(l uintptr) pt     { return pt{int32(int16(l & 0xffff)), int32(int16((l >> 16) & 0xffff))} }
func inside(p pt, r box) bool { return p.X >= r.L && p.X < r.R && p.Y >= r.T && p.Y < r.B }

func windowProc(hwnd uintptr, m uint32, w, l uintptr) uintptr {
	switch m {
	case 0x000F:
		render(hwnd)
		return 0
	case 0x0014:
		return 1
	case 0x0084:
		p := coords(l)
		toClient.Call(hwnd, uintptr(unsafe.Pointer(&p)))
		if inside(p, box{0, 0, 330, 39}) {
			return 2
		}
	case 0x0202:
		p := coords(l)
		switch {
		case inside(p, box{338, 8, 363, 33}):
			call(user, "DestroyWindow").Call(hwnd)
		case inside(p, box{16, 176, 139, 207}):
			refresh(hwnd)
		case inside(p, box{147, 176, 254, 207}):
			open(repo)
		case inside(p, box{16, 43, 364, 130}) && validSHA.MatchString(data.SHA):
			open(repo + "/commit/" + data.SHA)
		}
		return 0
	case 0x0100:
		switch w {
		case 0x1b:
			call(user, "DestroyWindow").Call(hwnd)
			return 0
		case 0x52:
			refresh(hwnd)
			return 0
		case 0x47:
			open(repo)
			return 0
		}
	case 0x0113:
		refresh(hwnd)
		return 0
	case 0x8001:
		select {
		case r := <-answer:
			updating = false
			offline = r.Err != nil
			if !offline {
				data = r.S
			} else if time.Since(data.Seen) > 24*time.Hour {
				data = snapshot{}
			}
			redraw(hwnd)
		default:
		}
		return 0
	case 0x0002:
		if cancel != nil {
			cancel()
		}
		call(user, "KillTimer").Call(hwnd, 1)
		call(user, "PostQuitMessage").Call(0)
		return 0
	}
	r, _, _ := def.Call(hwnd, uintptr(m), w, l)
	return r
}

func main() {
	runtime.LockOSThread()
	data = getCache(time.Now())
	baseFont, largeFont, smallFont = font(15, 600), font(27, 700), font(13, 500)
	for _, f := range []uintptr{baseFont, largeFont, smallFont} {
		if f != 0 {
			defer del.Call(f)
		}
	}
	h, _, _ := call(syscall.NewLazyDLL("kernel32.dll"), "GetModuleHandleW").Call(0)
	cursor, _, _ := call(user, "LoadCursorW").Call(0, 32512)
	c := windowClass{Size: uint32(unsafe.Sizeof(windowClass{})), Proc: syscall.NewCallback(windowProc), Instance: h, Cursor: cursor, Class: class}
	registered, _, _ := call(user, "RegisterClassExW").Call(uintptr(unsafe.Pointer(&c)))
	if registered == 0 {
		return
	}
	sw, _, _ := call(user, "GetSystemMetrics").Call(0)
	var x uintptr = 16
	if sw > 402 {
		x = sw - 402
	}
	hwnd, _, _ := call(user, "CreateWindowExW").Call(0, uintptr(unsafe.Pointer(class)), uintptr(unsafe.Pointer(title)), 0x80000000, x, 38, 380, 242, 0, 0, h, 0)
	if hwnd == 0 {
		return
	}
	call(user, "ShowWindow").Call(hwnd, 5)
	call(user, "SetTimer").Call(hwnd, 1, 600000, 0)
	refresh(hwnd)
	var m msg
	for {
		r, _, _ := call(user, "GetMessageW").Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0)
		if int32(r) <= 0 {
			break
		}
		call(user, "TranslateMessage").Call(uintptr(unsafe.Pointer(&m)))
		call(user, "DispatchMessageW").Call(uintptr(unsafe.Pointer(&m)))
	}
}
