from pathlib import Path
root=Path(__file__).parent
html=(root/'index.html').read_text()
html=html.replace('data-view="cef"','data-view="demo"')
html=html.replace('</head>','  <link rel="stylesheet" href="demo.css">\n  <script defer src="demo.js"></script>\n</head>')
html=html.replace('</body>','  <div class="demo-note" id="demo-note" role="status">Демонстрация · Тестовые данные</div>\n  <button class="demo-reopen configure" type="button" id="demo-reopen" hidden>Открыть стенд</button>\n</body>')
(root/'demo.html').write_text(html)
