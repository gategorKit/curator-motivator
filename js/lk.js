/* Импорт ЛК 100балльного.
   Источники: HTML буфера (с сохранением переносов), TSV от команды,
   сырой текст (Ctrl+A Ctrl+C на странице ЛК). Команда сама скроллит
   ленивую таблицу и собирает все строки по VK ID. */
(function () {
  const CM = (window.CM = window.CM || {});

  const VK_RE = /VK\s*ID:\s*(\d{3,})/i;
  const VK_LINE = /^\s*VK\s*ID:/i;
  const DATE_RE = /(\d{2})\.(\d{2})\.(\d{4})(?:\s*\/\s*(\d{2}):(\d{2}))?/;
  const PCT_RE = /(\d+(?:[.,]\d+)?)\s*%/;
  const BARE_PCT = /^\d+(?:[.,]\d+)?\s*%$/;
  const PHONE_LINE = /^\+?7[\d\s()-]{9,}$/;
  const PHONE_ANY = /\+?7[\d\s()-]{9,}/g;
  const PHONE_TAIL = /\b\d{3}\s\d{3}\s\d{2}\s\d{2}\b/g; // остаток телефона без 7
  const HEADER_WORD =
    /^(ученик|результ|сдав|бронза|серебро|золото|высшая|не указан)/i;
  const LESSON_RE = /Урок\s*№\s*(\d+)/i;

  function parseDeadline(s) {
    const m = String(s).match(DATE_RE);
    if (!m) return null;
    return new Date(
      +m[3],
      +m[2] - 1,
      +m[1],
      m[4] ? +m[4] : 23,
      m[5] ? +m[5] : 59,
    ).getTime();
  }
  function parseCellText(s) {
    s = String(s == null ? "" : s)
      .replace(/\s+/g, " ")
      .trim();
    if (!s || s === "-/-") return { pct: null, deadline: null };
    const p = s.match(PCT_RE);
    return {
      pct: p ? parseFloat(p[1].replace(",", ".")) : null,
      deadline: parseDeadline(s),
    };
  }
  function cleanName(t) {
    return String(t || "")
      .replace(/VK\s*ID:\s*\d{3,}/gi, "")
      .replace(PHONE_ANY, "")
      .replace(PHONE_TAIL, "")
      .replace(/\s+/g, " ")
      .trim();
  }
  function isDateName(n) {
    return /^\d{2}\.\d{2}\.\d{4}/.test(String(n || "").trim());
  }

  /* Текст ячейки с сохранением границ блоков (главный фикс склейки ID+телефон) */
  function cellText(el) {
    const clone = el.cloneNode(true);
    clone.querySelectorAll("br").forEach((b) => b.replaceWith("\n"));
    clone
      .querySelectorAll("div,p,li,tr,h1,h2,h3,h4,h5,h6,section,article,td,th")
      .forEach((b) => b.append("\n"));
    return clone.textContent
      .replace(/[ \t]+/g, " ")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .join("\n");
  }
  function splitStudentCell(text) {
    const lines = String(text).split("\n");
    const vi = lines.findIndex((l) => VK_LINE.test(l));
    if (vi < 0) {
      const m = String(text).match(VK_RE);
      return { name: cleanName(text), vk: m ? m[1] : null };
    }
    const vk = (lines[vi].match(VK_RE) || [])[1] || null;
    const name = cleanName(lines.slice(0, vi).join(" "));
    return { name, vk };
  }

  /* ---------- HTML из буфера ---------- */
  function fromHtml(html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const table = [...doc.querySelectorAll("table")].find((t) =>
      VK_RE.test(t.textContent),
    );
    if (!table) return null;
    const trs = [...table.querySelectorAll("tr")];
    let lessons = [],
      lessonStart = 3;
    for (const tr of trs) {
      const cells = [...tr.children].map(cellText);
      const idx = cells.findIndex((c) => LESSON_RE.test(c));
      if (idx >= 0) {
        lessonStart = idx;
        lessons = cells
          .slice(idx)
          .filter((c) => LESSON_RE.test(c))
          .map((c) => ({
            n: +c.match(LESSON_RE)[1],
            title: c.replace(/\n/g, " ").trim(),
          }));
        break;
      }
    }
    const students = [];
    for (const tr of trs) {
      if (!VK_RE.test(tr.textContent)) continue;
      const cells = [...tr.children].map(cellText);
      const st = splitStudentCell(cells[0]);
      if (!st.vk) continue;
      const lessonCells = cells.slice(lessonStart).map(parseCellText);
      students.push({
        name: st.name || "id" + st.vk,
        vk: st.vk,
        result: cells[1] || "",
        submitted: cells[2] || "",
        cells: lessonCells,
      });
    }
    if (!students.length) return null;
    if (!lessons.length) lessons = fallbackLessons(students);
    lessons.sort((a, b) => a.n - b.n);
    lessons.forEach((l, i) => (l.idx = i));
    const mismatch = align(students, lessons.length);
    return { lessons, students, source: "html", mismatch };
  }

  /* ---------- TSV от команды ---------- */
  function fromTsv(rows) {
    if (!rows || rows.length < 2) return null;
    const h = rows[0].map((c) => String(c).trim());
    const vi = h.findIndex((c) => /vk\s*id/i.test(c));
    if (vi < 0) return null;
    const li = h.findIndex((c) => LESSON_RE.test(c));
    const start = li >= 0 ? li : 4;
    const lessons = h.slice(start).map((c, i) => {
      const m = c.match(LESSON_RE);
      return { n: m ? +m[1] : i + 1, idx: i, title: c || "Урок " + (i + 1) };
    });
    const students = [];
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const vk = String(r[vi] || "").match(/\d{3,}/);
      if (!vk) continue;
      students.push({
        name: cleanName(r[0]) || "id" + vk[0],
        vk: vk[0],
        result: r[2] || "",
        submitted: r[3] || "",
        cells: r.slice(start).map(parseCellText),
      });
    }
    if (!students.length) return null;
    const mismatch = align(students, lessons.length);
    return { lessons, students, source: "tsv", mismatch };
  }

  /* ---------- Сырой текст (Ctrl+A Ctrl+C со страницы ЛК) ----------
     Пустые строки — разделители, НЕ ячейки. Ячейка = % (+дата/-/-) | дата | -/-. */
  function fromRaw(text) {
    const lines = String(text).replace(/\r\n?/g, "\n").split("\n");
    const anchors = [];
    lines.forEach((l, i) => {
      const m = l.match(VK_RE);
      if (m && VK_LINE.test(l)) anchors.push({ i, vk: m[1] });
    });
    if (anchors.length < 2) return null;

    const lessonMap = new Map();
    for (let i = 0; i < anchors[0].i; i++) {
      const m = lines[i].match(/^\s*Урок\s*№\s*(\d+)/i);
      if (!m) continue;
      let title = lines[i].trim();
      const nxt = (lines[i + 1] || "").trim();
      if (
        nxt &&
        !LESSON_RE.test(nxt) &&
        !VK_LINE.test(nxt) &&
        !BARE_PCT.test(nxt) &&
        !DATE_RE.test(nxt) &&
        !/^(Бронза|Серебро|Золото|Высшая|Не указан)/i.test(nxt)
      )
        title += " " + nxt;
      const n = +m[1];
      if (!lessonMap.has(n) || lessonMap.get(n).title.length < title.length)
        lessonMap.set(n, { n, title });
    }
    let lessons = [...lessonMap.values()].sort((a, b) => a.n - b.n);

    const students = [];
    for (let a = 0; a < anchors.length; a++) {
      const { i, vk } = anchors[a];
      let ni = i - 1;
      while (ni >= 0 && !lines[ni].trim()) ni--;
      let name = (lines[ni] || "").trim();
      if (
        HEADER_WORD.test(name) ||
        PHONE_LINE.test(name) ||
        BARE_PCT.test(name) ||
        DATE_RE.test(name)
      )
        name = "";
      const end = a + 1 < anchors.length ? anchors[a + 1].i - 1 : lines.length;
      let j = i + 1;
      while (j < end && !lines[j].trim()) j++;
      if (j < end && PHONE_LINE.test(lines[j].trim())) j++;
      let result = "",
        submitted = "",
        taken = 0;
      while (j < end && taken < 2) {
        const t = lines[j].trim();
        if (!t) {
          j++;
          continue;
        }
        if (BARE_PCT.test(t)) {
          if (!taken) result = t;
          else submitted = t;
          taken++;
          j++;
        } else break;
      }
      const cells = [];
      while (j < end) {
        const t = lines[j].trim();
        if (!t) {
          j++;
          continue;
        } // пустая строка = разделитель
        if (BARE_PCT.test(t)) {
          const pct = parseFloat(t);
          j++;
          let dl = null;
          while (j < end && !lines[j].trim()) j++;
          if (j < end) {
            const t2 = lines[j].trim();
            if (t2 === "-/-") j++;
            else if (DATE_RE.test(t2)) {
              dl = parseDeadline(t2);
              j++;
            }
          }
          cells.push({ pct, deadline: dl });
          continue;
        }
        if (t === "-/-") {
          cells.push({ pct: null, deadline: null });
          j++;
          continue;
        }
        if (DATE_RE.test(t)) {
          cells.push({ pct: null, deadline: parseDeadline(t) });
          j++;
          continue;
        }
        break; // имя следующего ученика и т.п.
      }
      students.push({
        name: cleanName(name) || "id" + vk,
        vk,
        result,
        submitted,
        cells,
      });
    }
    if (!lessons.length) lessons = fallbackLessons(students);
    lessons.forEach((l, i) => (l.idx = i));
    const mismatch = align(students, lessons.length);
    return { lessons, students, source: "raw", mismatch };
  }

  function fallbackLessons(students) {
    const n = Math.max(...students.map((s) => s.cells.length));
    return Array.from({ length: n }, (_, i) => ({
      n: i + 1,
      idx: i,
      title: "Урок " + (i + 1),
    }));
  }
  function align(students, L) {
    let bad = 0;
    students.forEach((s) => {
      if (s.cells.length !== L) bad++;
      while (s.cells.length < L) s.cells.push({ pct: null, deadline: null });
      if (s.cells.length > L) s.cells.length = L;
    });
    return bad;
  }

  function detect(text, html, rows) {
    if (html && VK_RE.test(html)) {
      const r = fromHtml(html);
      if (r) return r;
    }
    const t = fromTsv(rows);
    if (t) return t;
    if (text && VK_RE.test(text)) return fromRaw(text);
    return null;
  }

  /* Выбор урока: для текущего слота берём последний пробник, включая входной
     (в модуле может быть только один пробник). */
  function defaultLesson(lk, slotKey) {
    const probs = lk.lessons.filter((l) => /пробник/i.test(l.title));
    const entry = lk.lessons.find((l) => /входн/i.test(l.title));
    if (slotKey === "entry")
      return entry ? entry.idx : probs[0] ? probs[0].idx : -1;
    if (slotKey === "prev")
      return probs.length > 1 ? probs[probs.length - 2].idx : -1;
    return probs.length ? probs[probs.length - 1].idx : -1;
  }

  /* ---------- Команда для консоли ЛК ----------
     Сама скроллит ленивую таблицу, собирает строки по VK ID (дедуп),
     работает с tr и div, заголовки уроков собирает по горизонтали. */
  const COMMAND = [
    "(async function(){",
    "  var VK=/VK\\s*ID:\\s*(\\d{3,})/i, LESS=/Урок\\s*№\\s*(\\d+)/i;",
    "  var sleep=function(ms){return new Promise(function(r){setTimeout(r,ms);});};",
    "  var marks=function(t){return (t.match(/\\d{2}\\.\\d{2}\\.\\d{4}|\\/|-\\/|-|\\d+%/g)||[]).length;};",
    "  marks=function(t){return (t.match(/\\d{2}\\.\\d{2}\\.\\d{4}/g)||[]).length+(t.match(/-\\/-/g)||[]).length+(t.match(/\\d+%/g)||[]).length;};",
    "  function rowOf(node){",
    "    var el=node.parentElement;",
    "    while(el&&el!==document.body){",
    '      var t=el.innerText||"";var m=t.match(/VK\\s*ID:\\s*(\\d{3,})/g);',
    "      if(m&&m.length>1)return null;",
    "      if(m&&m.length===1&&marks(t)>=5)return el;",
    "      el=el.parentElement;",
    "    }",
    "    return null;",
    "  }",
    "  function vkNodes(){",
    "    var w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT,null),out=[],n;",
    "    while(n=w.nextNode()){if(/VK\\s*ID:/.test(n.nodeValue))out.push(n);}",
    "    return out;",
    "  }",
    "  var rows=new Map(),lessons=new Map();",
    "  function collect(){",
    "    vkNodes().forEach(function(n){",
    "      var r=rowOf(n);if(!r)return;var t=r.innerText;var m=t.match(VK);if(!m)return;",
    "      if(!rows.has(m[1]))rows.set(m[1],t);",
    "    });",
    '    var els=document.querySelectorAll("div,th,td,span,p");',
    "    for(var i=0;i<els.length;i++){",
    "      var e=els[i];if(e.children.length>2)continue;",
    '      var t=(e.innerText||"").trim();var m=t.match(LESS);',
    "      if(!m||t.length>140||VK.test(t))continue;",
    "      var num=+m[1];",
    '      if(!lessons.has(num)||lessons.get(num).length<t.length)lessons.set(num,t.replace(/\\n/g," "));',
    "    }",
    "  }",
    "  function scroller(el,horiz){",
    "    while(el&&el!==document.body){",
    "      var s=getComputedStyle(el);",
    "      var can=horiz?(el.scrollWidth>el.clientWidth+40&&/auto|scroll/.test(s.overflowX)):(el.scrollHeight>el.clientHeight+40&&/auto|scroll/.test(s.overflowY));",
    "      if(can)return el;el=el.parentElement;",
    "    }",
    "    return null;",
    "  }",
    "  collect();",
    "  var first=rowOf(vkNodes()[0]||document.body);",
    '  if(!first){alert("Строки с VK ID не найдены. Открой ЛК → Список учеников.");return;}',
    "  var hs=scroller(first,true);",
    "  if(hs){var hw=hs.scrollWidth;for(var x=0;x<=hw;x+=hs.clientWidth*0.8){hs.scrollLeft=x;await sleep(250);collect();}hs.scrollLeft=0;}",
    "  var vs=scroller(first,false)||document.scrollingElement;",
    "  var last=-1,stable=0;",
    "  for(var k=0;k<300&&stable<4;k++){",
    "    collect();",
    "    var before=rows.size;",
    "    var top=vs.scrollTop;",
    "    vs.scrollTop=top+(vs.clientHeight||window.innerHeight)*0.8;",
    "    await sleep(350);",
    "    if(vs.scrollTop===top&&rows.size===before)stable++;else stable=0;",
    "    last=vs.scrollTop;",
    "  }",
    "  collect();",
    "  var L=[...lessons.keys()].sort(function(a,b){return a-b;});",
    "  function parseRow(t){",
    '    var lines=t.split("\\n").map(function(s){return s.trim();}).filter(Boolean);',
    "    var vi=lines.findIndex(function(l){return /VK\\s*ID:/.test(l);});",
    "    if(vi<0)return null;",
    "    var vk=(lines[vi].match(VK)||[])[1];",
    '    var name=lines.slice(0,vi).filter(function(l){return !/^7[\\d\\s()-]{9,}$/.test(l)&&!/^\\d+%$/.test(l);}).join(" ");',
    "    var i=vi+1;",
    "    if(i<lines.length&&/^7[\\d\\s()-]{9,}$/.test(lines[i]))i++;",
    '    var res="",sd="",taken=0;',
    "    while(i<lines.length&&taken<2&&/^\\d+%$/.test(lines[i])){if(!taken)res=lines[i];else sd=lines[i];taken++;i++;}",
    "    var cells=[];",
    "    while(i<lines.length){",
    "      var l=lines[i];",
    "      if(/^\\d+%$/.test(l)){var c=l;i++;",
    '        if(i<lines.length){if(/^\\d{2}\\.\\d{2}\\.\\d{4}/.test(lines[i])){c+=" "+lines[i];i++;}else if(lines[i]==="-/-"){i++;}}',
    "        cells.push(c);}",
    "      else if(/^\\d{2}\\.\\d{2}\\.\\d{4}/.test(l)){cells.push(l);i++;}",
    '      else if(l==="-/-"){cells.push("-/-");i++;}',
    "      else break;",
    "    }",
    '    return {name:name||("id"+vk),vk:vk,res:res,sd:sd,cells:cells};',
    "  }",
    '  var header=["Имя","VK ID","Результ.","Сдав."].concat(L.map(function(n){return lessons.get(n);}));',
    '  var out=[header.join("\\t")],bad=0;',
    "  rows.forEach(function(t){",
    "    var p=parseRow(t);if(!p)return;",
    "    if(p.cells.length!==L.length)bad++;",
    '    while(p.cells.length<L.length)p.cells.push("");',
    '    out.push([p.name,p.vk,p.res,p.sd].concat(p.cells.slice(0,L.length)).join("\\t"));',
    "  });",
    '  var tsv=out.join("\\n");',
    '  var msg="Учеников: "+(out.length-1)+", уроков: "+L.length+(bad?(", неровных строк: "+bad):"")+". Вставь в слот (Ctrl+V).";',
    '  try{await navigator.clipboard.writeText(tsv);console.log("✓ "+msg);}catch(e){window.prompt("Скопируй вручную (Ctrl+C):",tsv);}',
    "  alert(msg);",
    "})();",
  ].join("\n");

  const BOOKMARKLET = "javascript:" + encodeURIComponent(COMMAND);

  CM.lk = {
    detect,
    defaultLesson,
    parseCellText,
    parseDeadline,
    isDateName,
    cleanName,
    COMMAND,
    BOOKMARKLET,
  };
})();
