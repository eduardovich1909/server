"""Windows-only PrintWindow for current GTA game window. No desktop capture."""
from __future__ import annotations

import ntpath
import struct
import sys
import zlib
from pathlib import Path

_GAME = frozenset({"gta5.exe", "gta5_enhanced.exe", "ragemp_v.exe"})


def png_rgb(width: int, height: int, data: bytes) -> bytes:
    if min(width,height)<1 or len(data)!=width*height*3:
        raise ValueError("Неверный размер пикселей.")
    def chunk(tag, value):
        return struct.pack(">I",len(value))+tag+value+struct.pack(">I",zlib.crc32(tag+value)&0xffffffff)
    stride=width*3
    rows=b"".join(b"\0"+data[i:i+stride] for i in range(0,len(data),stride))
    return (b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR",struct.pack(">IIBBBBB",width,height,8,2,0,0,0))+
            chunk(b"IDAT",zlib.compress(rows,6))+chunk(b"IEND",b""))


def visibly_blank(data: bytes) -> bool:
    rgb=[data[i:i+3] for i in range(0,len(data),max(3,(len(data)//3000//3)*3))]
    return not rgb or len(set(rgb))<3 or max(max(v) for v in rgb)<8


def capture_foreground_gta(path: Path) -> None:
    if sys.platform != "win32":
        raise RuntimeError("Съёмка окна GTA доступна только в Windows.")
    import ctypes as c
    from ctypes import wintypes as w
    user=c.WinDLL("user32",use_last_error=True)
    gdi=c.WinDLL("gdi32",use_last_error=True)
    kernel=c.WinDLL("kernel32",use_last_error=True)
    HANDLE=w.HANDLE

    class Header(c.Structure):
        _fields_=[
            ("size",w.DWORD),("width",w.LONG),("height",w.LONG),
            ("planes",w.WORD),("bits",w.WORD),("compression",w.DWORD),("image_size",w.DWORD),
            ("xppm",w.LONG),("yppm",w.LONG),("colors",w.DWORD),("important",w.DWORD),
        ]

    def bind(dll,name,restype,*argtypes):
        f=getattr(dll,name);f.restype=restype;f.argtypes=argtypes;return f
    foreground=bind(user,"GetForegroundWindow",HANDLE)
    visible=bind(user,"IsWindowVisible",w.BOOL,HANDLE)
    iconic=bind(user,"IsIconic",w.BOOL,HANDLE)
    pid_for=bind(user,"GetWindowThreadProcessId",w.DWORD,HANDLE,c.POINTER(w.DWORD))
    rect_for=bind(user,"GetClientRect",w.BOOL,HANDLE,c.POINTER(w.RECT))
    window_dc=bind(user,"GetDC",HANDLE,HANDLE)
    release_dc=bind(user,"ReleaseDC",c.c_int,HANDLE,HANDLE)
    print_window=bind(user,"PrintWindow",w.BOOL,HANDLE,HANDLE,w.UINT)
    open_process=bind(kernel,"OpenProcess",HANDLE,w.DWORD,w.BOOL,w.DWORD)
    close_handle=bind(kernel,"CloseHandle",w.BOOL,HANDLE)
    image_path=bind(kernel,"QueryFullProcessImageNameW",w.BOOL,HANDLE,w.DWORD,w.LPWSTR,c.POINTER(w.DWORD))
    copy_dc=bind(gdi,"CreateCompatibleDC",HANDLE,HANDLE)
    create_dib=bind(gdi,"CreateDIBSection",HANDLE,HANDLE,c.POINTER(Header),w.UINT,c.POINTER(c.c_void_p),HANDLE,w.DWORD)
    select=bind(gdi,"SelectObject",HANDLE,HANDLE,HANDLE)
    free_object=bind(gdi,"DeleteObject",w.BOOL,HANDLE)
    free_dc=bind(gdi,"DeleteDC",w.BOOL,HANDLE)
    flush=bind(gdi,"GdiFlush",w.BOOL)
    hwnd=foreground()
    if not hwnd or not visible(hwnd) or iconic(hwnd):
        raise RuntimeError("На переднем плане нет открытого окна GTA.")
    pid=w.DWORD()
    if not pid_for(hwnd,c.byref(pid)) or not pid.value:
        raise RuntimeError("Не удалось определить процесс активного окна.")
    proc=open_process(0x1000,False,pid)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not proc:
        raise RuntimeError("Не удалось проверить процесс окна. Скриншот не сделан.")
    try:
        buffer=c.create_unicode_buffer(32768);size=w.DWORD(len(buffer))
        if not image_path(proc,0,buffer,c.byref(size)) or ntpath.basename(buffer.value).lower() not in _GAME:
            raise RuntimeError("Открыто не окно GTA/RAGE:MP. Скриншот не сделан.")
    finally:
        close_handle(proc)
    rect=w.RECT()
    if not rect_for(hwnd,c.byref(rect)):
        raise RuntimeError("Не удалось определить размер окна GTA.")
    width,height=rect.right-rect.left,rect.bottom-rect.top
    if min(width,height)<32 or width*height>12_000_000:
        raise RuntimeError("Размер окна не поддерживается.")
    if foreground()!=hwnd:
        raise RuntimeError("Активное окно сменилось до захвата.")
    dc=window_dc(hwnd)
    if not dc:
        raise RuntimeError("Нет доступа к окну GTA.")
    mem=bmp=previous=None
    ptr=c.c_void_p()
    try:
        mem=copy_dc(dc)
        if not mem:
            raise RuntimeError("Не удалось выделить контекст изображения.")
        hdr=Header(c.sizeof(Header),width,-height,1,32,0,width*height*4,0,0,0,0)
        bmp=create_dib(dc,c.byref(hdr),0,c.byref(ptr),None,0)
        if not bmp or not ptr.value:
            raise RuntimeError("Не удалось выделить буфер окна.")
        previous=select(mem,bmp)
        if not previous or previous==c.c_void_p(-1).value:
            previous=None
            raise RuntimeError("Не удалось выбрать буфер окна.")
        if foreground()!=hwnd or not print_window(hwnd,mem,0x1|0x2):
            raise RuntimeError("Игровое окно не поддержало PrintWindow или ушло на задний план.")
        flush()
        if foreground()!=hwnd:
            raise RuntimeError("Во время захвата активное окно сменилось. Файл не сохранён.")
        raw=c.string_at(ptr,width*height*4)
    finally:
        if previous:select(mem,previous)
        if bmp:free_object(bmp)
        if mem:free_dc(mem)
        release_dc(hwnd,dc)
    rgb=bytearray(width*height*3)
    rgb[0::3]=raw[2::4];rgb[1::3]=raw[1::4];rgb[2::3]=raw[0::4]
    if visibly_blank(rgb):
        raise RuntimeError("PrintWindow вернул пустой кадр. Попробуй оконный режим; экран целиком не снимаю.")
    with path.open("xb") as f:f.write(png_rgb(width,height,rgb))
