"""Regal QA desktop launcher. Do not start the game or tunnel automatically."""
from __future__ import annotations

import os
from pathlib import Path
import subprocess
from queue import Empty, SimpleQueue
import sys
import threading

from qa_core import SCENARIOS, Session, read_native_report, verify_qa_endpoint, _get_local_json
from qa_marker import verify_marker

BLOCKED="Закрытый QA-маршрут не подтверждён"
APP_NAME="Regal RP · Тестирование"
ACCEPTED={"passed":"Пройдено","failed":"Ошибка","skipped":"Пропущено","blocked":"Заблокировано","not_run":"Не выполнено"}

def expected_build(env=None):
    settings=os.environ if env is None else env
    return settings.get("REGAL_QA_EXPECTED_SHA"),settings.get("REGAL_QA_EXPECTED_RESOURCE_DIGEST")

def check_build(*, previous_boot=None, expected=None, fetch=_get_local_json):
    sha,digest=expected if expected is not None else expected_build()
    return verify_marker(fetch,sha,digest,previous_boot=previous_boot)

def results_root() -> Path:
    return Path(os.environ.get("LOCALAPPDATA",Path.home())) / "RegalQA" / "results"

def capture_subprocess(target: Path) -> int:
    from qa_core import CAPTURE_RE
    from capture import capture_foreground_gta
    root=results_root().resolve()
    target=target.resolve()
    try:
        if (target.parent.parent!=root or not target.parent.name.startswith("regal-qa-") or
            not CAPTURE_RE.fullmatch(target.name) or not (target.parent/"job.json").is_file()):
            raise ValueError("Недопустимый путь к файлу проверки.")
        capture_foreground_gta(target)
        print("Кадр GTA сохранён.")
        return 0
    except (OSError,ValueError,RuntimeError) as e:
        print(str(e),file=sys.stderr)
        return 1


def gui() -> int:
    import tkinter as tk
    from tkinter import messagebox, ttk

    expected=expected_build()
    win=tk.Tk()
    win.title(APP_NAME);win.geometry("660x590");win.minsize(630,540)
    win.configure(bg="#101115")
    style=ttk.Style(win)
    style.theme_use("clam")
    style.configure("TFrame", background="#101115")
    style.configure("TLabel", background="#101115", foreground="#e8e8ed",font=("Segoe UI",10))
    style.configure("Heading.TLabel",font=("Segoe UI",21,"bold"),foreground="#f8f8fa")
    style.configure("Quiet.TLabel",foreground="#b7bac5")
    style.configure("Status.TLabel",foreground="#f58a9d",font=("Segoe UI",10,"bold"))
    style.configure("TButton",background="#282b34",foreground="#f8f8fa",padding=(10,6),
                    bordercolor="#444850",lightcolor="#282b34",darkcolor="#282b34")
    style.map("TButton",background=[("active","#393c46")],foreground=[("disabled","#858894")])
    style.configure("Accent.TButton",background="#a52037",foreground="#fff",
                    bordercolor="#d43c53",lightcolor="#a52037",darkcolor="#a52037",
                    font=("Segoe UI",10,"bold"))
    style.map("Accent.TButton",background=[("disabled","#282b34"),("active","#c7334d")],
              foreground=[("disabled","#858894")])
    style.configure("TCheckbutton",background="#101115",foreground="#e8e8ed")
    style.map("TCheckbutton",background=[("active","#181a21")],
              foreground=[("disabled","#858894")])
    style.configure("TCombobox",fieldbackground="#21232b",selectbackground="#21232b",
                    foreground="#fff",background="#282b34",arrowcolor="#e8e8ed")
    win.option_add("*TCombobox*Listbox.background","#21232b")
    win.option_add("*TCombobox*Listbox.foreground","#fff")

    surface=ttk.Frame(win,padding=18);surface.pack(fill="both",expand=True)
    ttk.Label(surface,text="REGAL RP / QA",style="Heading.TLabel").pack(anchor="w")
    ttk.Label(surface,text="Изолированный игровой стенд. Ручные отметки и серверные наблюдения идут раздельно.",
              style="Quiet.TLabel",wraplength=610).pack(anchor="w",pady=(4,10))
    bar=ttk.Frame(surface);bar.pack(fill="x")
    selector=ttk.Combobox(bar,state="readonly",values=[s.label for s in SCENARIOS],width=25)
    selector.current(0);selector.pack(side="left",padx=(0,8))
    start=ttk.Button(bar,text="Запустить тестирование",style="Accent.TButton");start.pack(side="left",padx=(0,8))
    stop=ttk.Button(bar,text="Остановить тестирование");stop.pack(side="left")
    status=tk.StringVar(value="Выбери сценарий. Без подтверждённого отдельного QA-канала тест не начнётся.")
    ttk.Label(surface,textvariable=status,style="Status.TLabel",wraplength=610).pack(fill="x",pady=(12,8))
    listbox=tk.Listbox(surface,height=6,background="#181b23",foreground="#ececf0",
                       selectbackground="#673747",selectforeground="#fff",font=("Segoe UI",10),
                       borderwidth=0,highlightthickness=1,highlightbackground="#464a55",
                       activestyle="dotbox",exportselection=False)
    listbox.pack(fill="both",expand=True,pady=(0,9))
    actions=ttk.Frame(surface);actions.pack(fill="x")
    verdicts=[]
    for val in ("passed","failed","blocked","skipped"):
        btn=ttk.Button(actions,text=ACCEPTED[val],command=lambda v=val:record(v))
        btn.pack(side="left",padx=(0,7));verdicts.append(btn)
    screenshots=ttk.Frame(surface);screenshots.pack(fill="x",pady=(10,0))
    opt_in=tk.BooleanVar(value=False)
    allow_image=ttk.Checkbutton(screenshots,text="Снимать только активное окно GTA/RAGE:MP",variable=opt_in)
    allow_image.pack(side="left",padx=(0,7))
    image=ttk.Button(screenshots,text="Скриншот через 3 с");image.pack(side="left")
    outputs=ttk.Frame(surface);outputs.pack(fill="x",pady=(9,0))
    reveal=ttk.Button(outputs,text="Открыть результаты");reveal.pack(side="left",padx=(0,7))
    archive=ttk.Button(outputs,text="Создать ZIP");archive.pack(side="left")
    gallery=ttk.Button(outputs,text="Посмотреть скриншоты");gallery.pack(side="left",padx=(8,0))
    native=ttk.Frame(surface);native.pack(fill="x",pady=(9,0))
    copy_native=ttk.Button(native,text="Скопировать команду GTA");copy_native.pack(side="left",padx=(0,7))
    poll_native=ttk.Button(native,text="Забрать наблюдение");poll_native.pack(side="left")
    field=ttk.Label(surface,text="Снимки и отчёт хранятся локально. Не публикуй кадры с личными данными.",
                    style="Quiet.TLabel",wraplength=610)
    field.pack(anchor="w",pady=(10,0))

    session=None;generation=0;checking=False;pending=None;closed=False;native_waiting=False
    child=None
    lock=threading.Lock()

    events=SimpleQueue()

    def schedule_ui(fn,*args):
        if not closed:events.put((fn,args))

    def drain():
        while not closed:
            try:fn,args=events.get_nowait()
            except Empty:break
            fn(*args)
        if not closed:win.after(75,drain)

    def button(widget,enabled):
        widget.configure(state="normal" if enabled else "disabled")

    def refresh(keep=None):
        active=session is not None and session.state=="running"
        scenario=session.scenario if session else SCENARIOS[selector.current()]
        listbox.delete(0,tk.END)
        for i,check in enumerate(scenario.checks):
            result=(session.observations[i]["result"] if session else "not_run")
            listbox.insert(tk.END,f"{i+1:02}. [{ACCEPTED[result]}] {check}")
        if len(scenario.checks)>0:
            i=keep if keep is not None else next((i for i in range(len(scenario.checks))
                if not session or session.observations[i]["result"]=="not_run"),0)
            listbox.selection_set(i);listbox.activate(i)
        selector.configure(state="disabled" if active or checking else "readonly")
        button(start,not active and not checking);button(stop,active or checking)
        for btn in verdicts:button(btn,active)
        button(reveal,session is not None);button(archive,session is not None and not active)
        button(gallery,session is not None and any(session.folder.glob("screenshot-*.png")))
        native_active=active and session.scenario.slug=="selected-actor"
        button(copy_native,native_active);button(poll_native,native_active and not native_waiting)
        button(allow_image,active and sys.platform=="win32")
        button(image,active and opt_in.get() and pending is None and child is None and sys.platform=="win32")

    def current_marker(run):
        return check_build(previous_boot=run.marker_start["bootId"],expected=expected)

    def check_done(ticket,scenario,proof):
        nonlocal session,checking
        if not checking or ticket != generation:return
        checking=False
        if not proof:
            status.set("Точная сборка QA не подтверждена. Нужны ожидаемые SHA и дайджест ресурсов из проверенной подготовки, свежий marker-v2. Обычный сервер не затронут.")
            refresh();return
        try:
            session=Session.new(results_root(),scenario,marker=proof)
            if scenario.slug=="selected-actor":
                status.set("QA-маршрут подтверждён. Скопируй команду, выполни её в закрытой GTA и забери наблюдение.")
            else:status.set("QA-маршрут подтверждён. Выполняй пункты вручную в GTA.")
        except (OSError,ValueError):
            status.set("Не удалось создать отчёт подтверждённой QA. Повтори проверку.")
        refresh()

    def begin():
        nonlocal checking,generation,session
        if checking or (session and session.state=="running"):return
        scenario=SCENARIOS[selector.current()]
        checking=True;session=None;generation+=1;ticket=generation
        opt_in.set(False)
        status.set("Проверяю точную сборку отдельного QA-маршрута…")
        refresh()
        threading.Thread(target=lambda:schedule_ui(check_done,ticket,scenario,check_build(expected=expected)),daemon=True).start()

    def halt():
        nonlocal checking,generation,pending,native_waiting
        generation+=1;native_waiting=False
        checking=False
        if pending is not None:
            win.after_cancel(pending);pending=None
        with lock:
            if child is not None and child.poll() is None:
                child.kill()
        if session and session.state=="running":
            try:session.finish("stopped")
            except OSError:status.set("Тест остановлен, но сохранить отчёт не удалось.");refresh();return
        status.set("Остановлено. GTA, туннель и сервер не остановлены.")
        refresh()

    def record(result):
        if not session or session.state!="running" or not listbox.curselection():return
        index=listbox.curselection()[0]
        try:
            session.record(index,result,marker=current_marker(session))
        except (ValueError,OSError) as exc:
            status.set(str(exc) if isinstance(exc,ValueError) else "Не удалось записать результат.")
            refresh();return
        if session.state=="completed":
            status.set("Все пункты отмечены. Включай в ZIP только безопасные для отправки кадры.")
            with lock:
                if child is not None and child.poll() is None:child.kill()
        else:status.set("Наблюдение записано. Проверь следующий пункт в GTA.")
        refresh()

    def capture_done(ticket,success,msg,target):
        if closed or ticket!=generation:return
        if session and session.state=="running":
            try:
                if success:session.record_capture(target,marker=current_marker(session))
                status.set(msg if msg else ("Скриншот сохранён." if success else "Не удалось получить кадр игры."))
            except (ValueError,OSError) as exc:status.set(str(exc) if isinstance(exc,ValueError) else "Кадр не подтверждён в отчёте.")
        refresh()

    def capture_at(ticket):
        nonlocal pending
        pending=None
        if ticket!=generation or not opt_in.get() or not session or session.state!="running":
            refresh();return
        try:
            session.observe_marker(current_marker(session));session.persist()
            target=session.screenshot_target()
        except (ValueError,OSError) as exc:status.set(str(exc) if isinstance(exc,ValueError) else "Недоступен путь для снимка.");refresh();return
        def run():
            nonlocal child
            success=False;msg="Не удалось получить кадр игры."
            try:
                with lock:
                    if ticket!=generation or closed:return
                    python=Path(sys.executable)
                    console_python=python.with_name("python.exe")
                    if python.name.lower()=="pythonw.exe" and console_python.is_file():python=console_python
                    child=subprocess.Popen([str(python),str(Path(__file__).resolve()),"--capture",str(target)],
                      stdout=subprocess.PIPE,stderr=subprocess.PIPE,encoding="utf-8",errors="replace",
                      env={**os.environ,"PYTHONIOENCODING":"utf-8"},creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
                    proc=child
                try:
                    output,error=proc.communicate(timeout=8)
                    success=proc.returncode==0
                    msg=(output if success else error).strip() or msg
                except subprocess.TimeoutExpired:
                    proc.kill();proc.communicate();msg="Захват GTA не ответил за 8 секунд. Файл не сохранён."
            except OSError:
                pass
            finally:
                with lock:child=None
            schedule_ui(capture_done,ticket,success,msg,target)
        status.set("Снимаю только активное окно GTA…")
        threading.Thread(target=run,daemon=True).start()
        button(image,False)

    def delayed():
        nonlocal pending
        if pending is not None or not opt_in.get() or sys.platform!="win32":return
        if not session or session.state!="running":return
        status.set("Переключись в окно GTA. Снимок будет сделан через 3 секунды.")
        pending=win.after(3000,capture_at,generation)
        refresh(keep=listbox.curselection()[0] if listbox.curselection() else None)

    def copy_game_command():
        if not session or session.state!="running" or session.scenario.slug!="selected-actor":return
        try:session.observe_marker(current_marker(session));session.persist()
        except (ValueError,OSError) as exc:status.set(str(exc) if isinstance(exc,ValueError) else "Не удалось проверить запуск.");refresh();return
        win.clipboard_clear()
        win.clipboard_append("/regalqa "+session.uid)
        status.set("Команда скопирована. Вставь её только в чат закрытого QA-сервера GTA.")

    def native_done(ticket,run_id,value):
        nonlocal native_waiting
        if closed or ticket!=generation or not session or session.uid!=run_id:return
        native_waiting=False
        if session.state!="running":
            refresh();return
        if value is None:
            status.set("Наблюдения не найдено. Проверь QA-аккаунт, маршрут и команду.")
        else:
            try:
                session.record_native(value,marker=current_marker(session))
                status.set("Серверное наблюдение сохранено отдельно. Кадр и действия игрока не проверены.")
            except (OSError,ValueError):
                status.set("Не удалось записать проверенное наблюдение.")
        refresh()

    def retrieve_native():
        nonlocal native_waiting
        if not session or session.state!="running" or session.scenario.slug!="selected-actor" or native_waiting: return
        try:session.observe_marker(current_marker(session));session.persist()
        except (ValueError,OSError) as exc:status.set(str(exc) if isinstance(exc,ValueError) else "Не удалось проверить запуск.");refresh();return
        native_waiting=True
        ticket,run_id=generation,session.uid
        refresh()
        threading.Thread(target=lambda:schedule_ui(native_done,ticket,run_id,read_native_report(run_id)),daemon=True).start()

    def show_folder():
        if not session:return
        try:
            if not hasattr(os,"startfile"):raise OSError()
            os.startfile(str(session.folder))
        except OSError:
            status.set("Папка результатов: "+str(session.folder))

    def view_capture():
        if not session:return
        from qa_core import CAPTURE_RE
        shots=[p for p in session.folder.iterdir() if CAPTURE_RE.fullmatch(p.name)
               and p.is_file() and not p.is_symlink() and p.resolve().parent==session.folder.resolve()]
        if not shots:return
        latest=sorted(shots)[-1]
        try:
            if not hasattr(os,"startfile"):raise OSError()
            os.startfile(str(latest))
        except OSError:status.set("Последний скриншот: "+latest.name)

    def export():
        if not session or session.state=="running":return
        try:
            output=session.archive()
            status.set("ZIP сохранён: "+output.name+". Перед отправкой проверь кадры.")
            if hasattr(os,"startfile"):os.startfile(str(output.parent))
        except (OSError,ValueError) as exc:status.set(str(exc) if isinstance(exc,ValueError) else "Не удалось сформировать ZIP результатов.")

    def on_close():
        nonlocal closed
        if session and session.state=="running":
            if not messagebox.askyesno(APP_NAME,"Остановить проверку и закрыть окно?"):return
        halt();closed=True;win.destroy()

    start.configure(command=begin)
    stop.configure(command=halt)
    image.configure(command=delayed)
    copy_native.configure(command=copy_game_command)
    poll_native.configure(command=retrieve_native)
    reveal.configure(command=show_folder)
    archive.configure(command=export)
    gallery.configure(command=view_capture)
    opt_in.trace_add("write",lambda *a:refresh(keep=listbox.curselection()[0] if listbox.curselection() else None))
    selector.bind("<<ComboboxSelected>>",lambda _:refresh())
    win.protocol("WM_DELETE_WINDOW",on_close)
    refresh();win.after(75,drain);win.mainloop()
    return 0


if __name__=="__main__":
    if len(sys.argv)==3 and sys.argv[1]=="--capture":
        raise SystemExit(capture_subprocess(Path(sys.argv[2])))
    if sys.argv[1:]==["--check-qa"]:
        ready=verify_qa_endpoint()
        print("Закрытый QA-маршрут v1 найден; версия не подтверждена" if ready else BLOCKED)
        raise SystemExit(0 if ready else 1)
    if sys.argv[1:]==["--check-qa-build"]:
        ready=check_build() is not None
        print("Закрытый QA marker-v2 соответствует ожидаемой сборке (не проверка GTA)" if ready else "Точная сборка QA не подтверждена")
        raise SystemExit(0 if ready else 1)
    if len(sys.argv)!=1:
        raise SystemExit(2)
    raise SystemExit(gui())
