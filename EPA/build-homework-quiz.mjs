import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');
const sourcePath = path.join(root, '课后作业.md');
const outputPath = path.join(__dirname, '课后作业刷题.html');

function clean(line) {
  return line
    .replace(/\r/g, '')
    .replace(/\*\*/g, '')
    .replace(/^>\s*/, '')
    .trim();
}

function squash(line) {
  return clean(line).replace(/^#+\s*/, '').replace(/\s+/g, ' ').trim();
}

function isAnswerLine(raw) {
  return /(?:Correct Answer|正确答案):/.test(raw.replace(/\*/g, ''));
}

function answerFromInline(raw) {
  const flat = raw.replace(/\*/g, '').replace(/\s+/g, '');
  const match = flat.match(/(?:CorrectAnswer|正确答案):\s*([A-D]|对|错|正确|错误)/i);
  if (!match) return null;
  return normalizeAnswer(match[1]);
}

function normalizeAnswer(value) {
  const answer = String(value).trim().toUpperCase();
  if (answer === '对' || answer === '正确') return 'A';
  if (answer === '错' || answer === '错误') return 'B';
  return answer;
}

function sectionize(markdown) {
  const lines = markdown.split('\n');
  const sections = [];
  let current = { title: '课后作业', lines: [] };

  for (const line of lines) {
    const match = line.trim().match(/^##\s*(.+)$/);
    if (match) {
      sections.push(current);
      current = { title: squash(match[1]), lines: [] };
    } else {
      current.lines.push(line);
    }
  }

  sections.push(current);
  return sections.filter((section) => section.title !== '课后作业');
}

function parseAnswerMap(lines) {
  const map = new Map();

  for (let i = 0; i < lines.length; i += 1) {
    const line = squash(lines[i]);
    let match = line.match(/^第(\d+)题[：:]\s*([A-D]|对|错|正确|错误)(?:\s+(.+))?$/i);
    if (!match) {
      match = line.match(/^(\d+)\.\s*([A-D]|对|错|正确|错误)(?:\s+(.+))?$/i);
    }
    if (!match) {
      match = line.match(/^(\d+)\s*([A-D])\s*(.+)$/i);
    }
    if (!match) continue;

    const no = Number(match[1]);
    const answer = normalizeAnswer(match[2]);
    const explanation = [];
    if (match[3]) explanation.push(match[3]);

    for (let j = i + 1; j < lines.length; j += 1) {
      const next = squash(lines[j]);
      if (!next || next.startsWith('```')) continue;
      if (
        /^第\d+题[：:]/.test(next) ||
        /^\d+\.\s*([A-D]|对|错|正确|错误)(?:\b|$|\s)/.test(next) ||
        /^\d+\s*[A-D]\s*.+/i.test(next) ||
        /^##\s/.test(next) ||
        /^速记/.test(next)
      ) {
        break;
      }
      explanation.push(next);
    }

    map.set(no, {
      answer,
      explanation: explanation.slice(0, 10).join('\n'),
    });
  }

  return map;
}

function parseQuestionBlock(block, section, answerMap) {
  const options = [];
  const questionLines = [];
  const inlineExplanation = [];
  let currentOption = null;
  let inlineAnswer = null;
  let seenOption = false;
  let collectingInlineExplanation = false;

  for (const raw of block.lines) {
    const line = clean(raw);
    if (!line || line.startsWith('```') || /^!\[/.test(line)) continue;

    if (isAnswerLine(raw)) {
      inlineAnswer = answerFromInline(raw);
      currentOption = null;
      continue;
    }

    if (/^(?:\*?我的答案|\*?My Answer)/.test(line)) {
      currentOption = null;
      continue;
    }

    if (/^(答案解析|Answer analysis)[：:]?$/i.test(line)) {
      collectingInlineExplanation = true;
      currentOption = null;
      continue;
    }

    if (collectingInlineExplanation) {
      if (/^(第\d+题|\d+\.\s*\(|[一二三四五六七八九十]+[、.])/.test(line)) {
        collectingInlineExplanation = false;
      } else {
        inlineExplanation.push(squash(line));
        continue;
      }
    }

    const optionMatch = line.match(/^([A-D])[.．]\s*(.*)$/i);
    if (optionMatch) {
      seenOption = true;
      currentOption = {
        key: optionMatch[1].toUpperCase(),
        text: squash(optionMatch[2]),
      };
      options.push(currentOption);
      continue;
    }

    if (seenOption && currentOption) {
      if (
        /^(答案解析|Answer analysis|解析|正确原因|原因)[：:]?/.test(line) ||
        /^(第\d+题|\d+\.\s*\(|[一二三四五六七八九十]+[、.])/.test(line)
      ) {
        currentOption = null;
        continue;
      }
      currentOption.text = squash(`${currentOption.text ? `${currentOption.text} ` : ''}${line}`);
      continue;
    }

    if (
      !seenOption &&
      !/^\d+\.\s*\(/.test(line) &&
      !/^第\d+题$/.test(line) &&
      !/(单选题|判断题|Single Choice|选择题)/.test(line)
    ) {
      questionLines.push(line);
    }
  }

  const answer = inlineAnswer || answerMap.get(block.no)?.answer || null;
  if (!answer) return null;

  const opt = options.length ? options : [{ key: 'A', text: '对' }, { key: 'B', text: '错' }];
  const explanation = polishExplanation(answerMap.get(block.no)?.explanation || inlineExplanation.join('\n'), opt, answer);

  return {
    id: `${slug(section.title)}-${block.no}`,
    chapter: section.title,
    no: block.no,
    type: block.type,
    question: squash(questionLines.join(' ')),
    options: opt,
    answer,
    explanation,
  };
}

function polishExplanation(explanation, options, answer) {
  const text = String(explanation || '').trim();
  const answerText = options.find((option) => option.key === answer)?.text;
  if (!text || !answerText || !text.startsWith(answerText)) return text;

  const next = text.slice(answerText.length, answerText.length + 1);
  if (!next || /[\s，。；：、,.!！?？;:\n]/.test(next)) return text;
  return `${answerText}。${text.slice(answerText.length)}`;
}

function parseSection(section) {
  const answerMap = parseAnswerMap(section.lines);
  const blocks = [];
  let kind = null;
  let active = null;
  let inAnswers = false;

  function closeActive() {
    if (active) {
      blocks.push(active);
      active = null;
    }
  }

  for (const raw of section.lines) {
    const line = clean(raw);
    const compact = squash(line);

    if (
      /^(用例图简洁解析|顺序图、通信图.*答案解析|活动图与状态图.*答案解析|UML预测试.*答案解析)/.test(compact)
    ) {
      closeActive();
      kind = null;
      inAnswers = true;
      continue;
    }

    if (inAnswers) continue;

    if (/(Single Choice|一[、.]?\s*单选题|一\.\s*单选题|单选题（共)/i.test(line)) {
      kind = 'choice';
    }
    if (/(二[、.]?\s*判断题|二\.\s*判断题|判断题（共)/i.test(line)) {
      kind = 'tf';
    }

    let match = line.match(/^(\d+)\.\s*\((Single Choice|单选题|判断题)\)/i);
    if (match) {
      closeActive();
      active = {
        no: Number(match[1]),
        type: /判断题/.test(match[2]) ? 'tf' : 'choice',
        lines: [raw],
      };
      continue;
    }

    match = line.match(/^第(\d+)题$/);
    if (match && kind) {
      closeActive();
      active = {
        no: Number(match[1]),
        type: kind,
        lines: [raw],
      };
      continue;
    }

    if (active) active.lines.push(raw);
  }

  closeActive();

  return blocks
    .map((block) => parseQuestionBlock(block, section, answerMap))
    .filter((question) => question && question.question && (question.type === 'choice' || question.type === 'tf'));
}

function slug(value) {
  return value
    .replace(/[^\p{Letter}\p{Number}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
}

function buildHtml(questions) {
  const chapters = [...new Set(questions.map((question) => question.chapter))];
  const choiceCount = questions.filter((question) => question.type === 'choice').length;
  const tfCount = questions.filter((question) => question.type === 'tf').length;
  const data = JSON.stringify({ questions, chapters, choiceCount, tfCount }, null, 2);

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>UML课后作业刷题</title>
<style>
:root {
  --bg: #eef1f4;
  --surface: #ffffff;
  --surface-2: #f7f9fb;
  --surface-3: #edf2f7;
  --text: #171b21;
  --muted: #67717f;
  --line: #d9e0e8;
  --line-strong: #b8c3cf;
  --accent: #1d4ed8;
  --accent-strong: #173ea8;
  --accent-soft: #e8f0ff;
  --ok: #167346;
  --ok-soft: #e7f6ed;
  --bad: #b44715;
  --bad-soft: #fff0e6;
  --seen: #7c5b13;
  --seen-soft: #fff7d6;
  --radius: 8px;
  --shadow: 0 18px 42px rgba(31, 42, 55, 0.12);
}
* { box-sizing: border-box; }
body {
  margin: 0;
  min-height: 100vh;
  background:
    linear-gradient(180deg, #f8fafc 0, var(--bg) 210px, #e7ebf0 100%);
  color: var(--text);
  font-family: "Avenir Next", "PingFang SC", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, sans-serif;
  line-height: 1.55;
}
button, select, input { font: inherit; }
button {
  border: 1px solid var(--line);
  background: var(--surface);
  color: var(--text);
  border-radius: var(--radius);
  padding: 9px 13px;
  cursor: pointer;
  transition: transform 120ms ease, border-color 120ms ease, background 120ms ease, color 120ms ease;
}
button:hover { border-color: var(--line-strong); }
button:active { transform: translateY(1px); }
button.primary {
  background: var(--accent);
  border-color: var(--accent);
  color: #fff;
}
button.primary:hover {
  background: var(--accent-strong);
  border-color: var(--accent-strong);
}
button.ghost { background: transparent; }
.app {
  width: min(980px, calc(100vw - 28px));
  margin: 0 auto;
  padding: 20px 0 34px;
}
.topbar {
  display: flex;
  justify-content: space-between;
  gap: 14px;
  align-items: end;
  margin-bottom: 12px;
}
h1 {
  margin: 0;
  font-size: 26px;
  line-height: 1.25;
  letter-spacing: 0;
}
.meta {
  color: var(--muted);
  font-size: 13px;
  margin-top: 4px;
}
.stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(74px, 1fr));
  gap: 8px;
  min-width: 246px;
}
.stat {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 9px 11px;
  box-shadow: 0 8px 20px rgba(31, 42, 55, 0.06);
}
.stat strong { display: block; font-size: 22px; line-height: 1; }
.stat span { display: block; color: var(--muted); font-size: 12px; margin-top: 3px; }
.layout {
  display: grid;
  grid-template-columns: 1fr;
  gap: 12px;
}
.panel {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}
.filters {
  display: grid;
  grid-template-columns: minmax(160px, 1.1fr) minmax(220px, 1.4fr) minmax(220px, 1.4fr) minmax(160px, 1fr) auto;
  gap: 10px;
  align-items: end;
  padding: 12px;
}
.field { margin: 0; }
.field label {
  display: block;
  font-size: 12px;
  color: var(--muted);
  margin: 0 0 5px;
}
select, input[type="search"] {
  width: 100%;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface-2);
  color: var(--text);
  padding: 10px 11px;
  min-height: 42px;
  outline: none;
}
select:focus, input[type="search"]:focus {
  border-color: var(--accent);
  background: var(--surface);
}
.seg {
  display: flex;
  gap: 6px;
  background: var(--surface-3);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 4px;
  min-height: 42px;
}
.seg button {
  flex: 1;
  min-width: 58px;
  border-color: transparent;
  background: transparent;
  padding: 7px 9px;
}
.seg button.active {
  border-color: #c7d8ff;
  background: var(--surface);
  color: var(--accent);
  font-weight: 700;
  box-shadow: 0 4px 10px rgba(29, 78, 216, 0.08);
}
.filter-actions {
  display: grid;
  grid-template-columns: 1.15fr 1fr 1fr;
  gap: 7px;
  margin: 0;
  min-width: 226px;
}
.filter-actions button { min-height: 42px; background: var(--surface-2); }
.filter-actions .mistake-entry {
  background: var(--bad-soft);
  border-color: #f0aa82;
  color: var(--bad);
  font-weight: 800;
}
.question-card {
  padding: 24px;
  min-height: 0;
  border-top: 4px solid var(--accent);
}
.q-head {
  display: flex;
  justify-content: space-between;
  gap: 14px;
  align-items: center;
  margin-bottom: 12px;
}
.pill {
  display: inline-flex;
  align-items: center;
  border-radius: 999px;
  padding: 5px 10px;
  font-size: 12px;
  color: #4b5563;
  background: var(--surface-3);
  margin-right: 4px;
}
.q-count {
  color: var(--accent);
  font-size: 14px;
  font-weight: 800;
}
.question {
  font-size: 22px;
  font-weight: 700;
  line-height: 1.5;
  margin: 12px 0 18px;
}
.options {
  display: grid;
  gap: 9px;
}
.option {
  width: 100%;
  display: grid;
  grid-template-columns: 36px minmax(0, 1fr);
  align-items: start;
  gap: 12px;
  text-align: left;
  padding: 13px 14px;
  min-height: 54px;
  background: var(--surface-2);
}
.option .key {
  display: inline-grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  border: 1px solid var(--line);
  color: var(--muted);
  font-weight: 700;
  background: var(--surface);
}
.option .text {
  min-width: 0;
  overflow-wrap: anywhere;
  padding-top: 2px;
}
.option.selected {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.option.correct {
  border-color: #8bd0a0;
  background: var(--ok-soft);
}
.option.correct .key {
  background: var(--ok);
  color: #fff;
  border-color: var(--ok);
}
.option.wrong {
  border-color: #f0aa82;
  background: var(--bad-soft);
}
.option.wrong .key {
  background: var(--bad);
  color: #fff;
  border-color: var(--bad);
}
.result {
  display: none;
  margin-top: 14px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 13px 14px;
  background: #fbfcfe;
}
.result.show { display: block; }
.result-title {
  font-weight: 800;
  margin-bottom: 7px;
}
.result-title.ok { color: var(--ok); }
.result-title.bad { color: var(--bad); }
.result-title.seen { color: var(--seen); }
.answer-line {
  background: var(--surface-3);
  border-radius: var(--radius);
  padding: 9px 11px;
  margin-bottom: 9px;
}
.explanation {
  white-space: pre-wrap;
  color: #374151;
  font-size: 15px;
}
.explanation-label {
  display: inline-block;
  margin-right: 8px;
  color: var(--text);
  font-weight: 800;
}
.nav-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 14px;
}
.nav-actions button { min-height: 40px; }
.list {
  margin-top: 12px;
  padding: 13px;
  box-shadow: 0 10px 28px rgba(31, 42, 55, 0.08);
}
.list-head {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  color: var(--muted);
  font-size: 13px;
  margin-bottom: 10px;
}
.jump-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(39px, 1fr));
  gap: 6px;
}
.jump {
  height: 34px;
  padding: 0;
  font-size: 13px;
  color: var(--muted);
  background: var(--surface-2);
}
.jump.current { border-color: var(--accent); color: var(--accent); font-weight: 800; }
.jump.revealed { background: var(--seen-soft); border-color: #ead487; color: var(--seen); }
.jump.done-ok { background: var(--ok-soft); border-color: #9bd5ac; color: var(--ok); }
.jump.done-bad,
.jump.mistake { background: var(--bad-soft); border-color: #efb08b; color: var(--bad); }
.empty {
  padding: 42px 20px;
  text-align: center;
  color: var(--muted);
}
@media (max-width: 940px) {
  .topbar { display: block; }
  .stats { margin-top: 14px; min-width: 0; }
  .filters { grid-template-columns: 1fr 1fr; }
  .filter-actions { grid-column: span 2; }
}
@media (max-width: 620px) {
  .app { width: min(100vw - 16px, 980px); padding-top: 12px; }
  h1 { font-size: 22px; }
  .stats { grid-template-columns: repeat(3, 1fr); }
  .stat { padding: 8px; }
  .filters { grid-template-columns: 1fr; padding: 10px; }
  .filter-actions { grid-column: auto; }
  .question-card { padding: 17px; }
  .question { font-size: 17px; }
  .q-head { align-items: flex-start; }
  .jump-grid { grid-template-columns: repeat(auto-fill, minmax(34px, 1fr)); }
}
</style>
</head>
<body>
<main class="app">
  <section class="topbar">
    <div>
      <h1>UML课后作业刷题</h1>
      <div class="meta">共 ${questions.length} 题：选择题 ${choiceCount}，判断题 ${tfCount}</div>
    </div>
    <div class="stats">
      <div class="stat"><strong id="statDone">0</strong><span>已做</span></div>
      <div class="stat"><strong id="statCorrect">0</strong><span>正确</span></div>
      <div class="stat"><strong id="statWrong">0</strong><span>错题本</span></div>
    </div>
  </section>

  <section class="layout">
    <aside class="panel filters">
      <div class="field">
        <label for="chapterFilter">章节</label>
        <select id="chapterFilter"></select>
      </div>
      <div class="field">
        <label>题型</label>
        <div class="seg" id="typeFilter">
          <button type="button" data-type="all" class="active">全部</button>
          <button type="button" data-type="choice">选择</button>
          <button type="button" data-type="tf">判断</button>
        </div>
      </div>
      <div class="field">
        <label>状态</label>
        <div class="seg" id="statusFilter">
          <button type="button" data-status="all" class="active">全部</button>
          <button type="button" data-status="unanswered">未做</button>
          <button type="button" data-status="wrong">错题本</button>
        </div>
      </div>
      <div class="field">
        <label for="searchBox">搜索</label>
        <input id="searchBox" type="search" placeholder="关键词">
      </div>
      <div class="filter-actions">
        <button type="button" id="wrongBookBtn" class="mistake-entry">错题本 0</button>
        <button type="button" id="randomBtn">随机</button>
        <button type="button" id="clearBtn">清进度</button>
      </div>
    </aside>

    <section>
      <article class="panel question-card" id="questionCard"></article>
      <article class="panel list">
        <div class="list-head">
          <span id="listTitle">题目列表</span>
          <span id="listSummary"></span>
        </div>
        <div class="jump-grid" id="jumpGrid"></div>
      </article>
    </section>
  </section>
</main>

<script>
const QUIZ_DATA = ${data};
const QUESTIONS = QUIZ_DATA.questions;
const STORAGE_KEY = 'uml-homework-quiz-progress-v2';
const WRONG_BOOK_KEY = 'uml-homework-quiz-wrongbook-v1';
const state = {
  chapter: 'all',
  type: 'all',
  status: 'all',
  search: '',
  currentId: QUESTIONS[0]?.id || '',
  progress: loadProgress(),
  wrongBook: loadWrongBook(),
};
window.__QUIZ_STATS__ = {
  total: QUESTIONS.length,
  choice: QUIZ_DATA.choiceCount,
  tf: QUIZ_DATA.tfCount,
  chapters: QUIZ_DATA.chapters,
};

const els = {
  chapterFilter: document.getElementById('chapterFilter'),
  typeFilter: document.getElementById('typeFilter'),
  statusFilter: document.getElementById('statusFilter'),
  searchBox: document.getElementById('searchBox'),
  questionCard: document.getElementById('questionCard'),
  jumpGrid: document.getElementById('jumpGrid'),
  listSummary: document.getElementById('listSummary'),
  statDone: document.getElementById('statDone'),
  statCorrect: document.getElementById('statCorrect'),
  statWrong: document.getElementById('statWrong'),
  wrongBookBtn: document.getElementById('wrongBookBtn'),
  randomBtn: document.getElementById('randomBtn'),
  clearBtn: document.getElementById('clearBtn'),
};

init();

function init() {
  seedWrongBookFromProgress();
  renderChapterFilter();
  bindControls();
  render();
}

function loadProgress() {
  return loadJson(STORAGE_KEY, {});
}

function loadWrongBook() {
  return loadJson(WRONG_BOOK_KEY, {});
}

function loadJson(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key) || JSON.stringify(fallback));
  } catch {
    return fallback;
  }
}

function saveProgress() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state.progress));
}

function saveWrongBook() {
  localStorage.setItem(WRONG_BOOK_KEY, JSON.stringify(state.wrongBook));
}

function seedWrongBookFromProgress() {
  let changed = false;
  for (const question of QUESTIONS) {
    const record = state.progress[question.id];
    if ((record?.revealed || (record?.correct === false && record.chosen)) && !state.wrongBook[question.id]) {
      state.wrongBook[question.id] = {
        count: 1,
        lastChosen: record.chosen || '',
        source: record.revealed ? 'reveal' : 'wrong',
        updatedAt: record.updatedAt || Date.now(),
      };
      changed = true;
    }
  }
  if (changed) saveWrongBook();
}

function renderChapterFilter() {
  els.chapterFilter.innerHTML = '<option value="all">全部章节</option>' +
    QUIZ_DATA.chapters.map((chapter) => '<option value="' + escapeAttr(chapter) + '">' + escapeHtml(chapter) + '</option>').join('');
}

function bindControls() {
  els.chapterFilter.addEventListener('change', () => {
    state.chapter = els.chapterFilter.value;
    syncCurrent();
    render();
  });

  els.searchBox.addEventListener('input', () => {
    state.search = els.searchBox.value.trim();
    syncCurrent();
    render();
  });

  els.typeFilter.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-type]');
    if (!button) return;
    state.type = button.dataset.type;
    activateButtonGroup(els.typeFilter, button);
    syncCurrent();
    render();
  });

  els.statusFilter.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-status]');
    if (!button) return;
    state.status = button.dataset.status;
    activateButtonGroup(els.statusFilter, button);
    syncCurrent();
    render();
  });

  els.randomBtn.addEventListener('click', () => {
    const list = filteredQuestions();
    if (!list.length) return;
    state.currentId = list[Math.floor(Math.random() * list.length)].id;
    render();
  });

  els.clearBtn.addEventListener('click', () => {
    if (!confirm('清空刷题进度？错题本会保留。')) return;
    state.progress = {};
    saveProgress();
    render();
  });

  els.wrongBookBtn.addEventListener('click', () => {
    enterWrongBook();
  });

  document.addEventListener('keydown', (event) => {
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || event.metaKey || event.ctrlKey || event.altKey) return;

    const question = QUESTIONS.find((item) => item.id === state.currentId);
    if (!question) return;

    const key = event.key.toLowerCase();
    const answerKeys = ['a', 'b', 'c', 'd'];
    if (answerKeys.includes(key)) {
      const answer = key.toUpperCase();
      if (question.options.some((option) => option.key === answer)) {
        event.preventDefault();
        choose(question, answer);
      }
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      go(-1);
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      go(1);
    }
  });
}

function activateButtonGroup(group, activeButton) {
  group.querySelectorAll('button').forEach((button) => button.classList.toggle('active', button === activeButton));
}

function enterWrongBook() {
  state.chapter = 'all';
  state.type = 'all';
  state.status = 'wrong';
  state.search = '';
  els.chapterFilter.value = 'all';
  els.searchBox.value = '';
  activateButtonGroup(els.typeFilter, els.typeFilter.querySelector('[data-type="all"]'));
  activateButtonGroup(els.statusFilter, els.statusFilter.querySelector('[data-status="wrong"]'));
  syncCurrent();
  render();
}

function filteredQuestions() {
  const keyword = state.search.toLowerCase();
  return QUESTIONS.filter((question) => {
    const record = state.progress[question.id];
    const inWrongBook = Boolean(state.wrongBook[question.id]);
    if (state.chapter !== 'all' && question.chapter !== state.chapter) return false;
    if (state.type !== 'all' && question.type !== state.type) return false;
    if (state.status === 'unanswered' && record) return false;
    if (state.status === 'wrong' && !inWrongBook) return false;
    if (keyword) {
      const haystack = [question.chapter, question.question, ...question.options.map((option) => option.text)].join(' ').toLowerCase();
      if (!haystack.includes(keyword)) return false;
    }
    return true;
  });
}

function syncCurrent() {
  const list = filteredQuestions();
  if (!list.some((question) => question.id === state.currentId)) {
    state.currentId = list[0]?.id || '';
  }
}

function render() {
  syncCurrent();
  renderStats();
  renderQuestion();
  renderJumpGrid();
}

function renderStats() {
  const records = Object.values(state.progress);
  const wrongBookCount = Object.keys(state.wrongBook).length;
  els.statDone.textContent = records.length;
  els.statCorrect.textContent = records.filter((record) => record.correct).length;
  els.statWrong.textContent = wrongBookCount;
  els.wrongBookBtn.textContent = '错题本 ' + wrongBookCount;
}

function renderQuestion() {
  const list = filteredQuestions();
  const question = QUESTIONS.find((item) => item.id === state.currentId);
  if (!list.length || !question) {
    els.questionCard.innerHTML = '<div class="empty">没有符合条件的题目</div>';
    return;
  }

  const index = list.findIndex((item) => item.id === question.id);
  const record = state.progress[question.id];
  const mistake = state.wrongBook[question.id];
  const answered = Boolean(record);
  const answerOption = question.options.find((option) => option.key === question.answer);
  const answerText = answerOption ? answerOption.key + '. ' + answerOption.text : question.answer;
  const typeLabel = question.type === 'tf' ? '判断题' : '选择题';
  const resultClass = record?.revealed ? 'seen' : (record?.correct ? 'ok' : 'bad');
  const resultText = record?.revealed ? '已显示答案' : (record ? (record.correct ? '答对了' : '答错了') : '');

  els.questionCard.innerHTML = \`
    <div class="q-head">
      <div>
        <span class="pill">\${escapeHtml(question.chapter)}</span>
        <span class="pill">\${typeLabel}</span>
        \${mistake ? '<span class="pill">错题本 ' + mistake.count + '次</span>' : ''}
      </div>
      <div class="q-count">\${displayNo(question)} / \${QUESTIONS.length}</div>
    </div>
    <div class="question">第\${displayNo(question)}题　\${escapeHtml(question.question)}</div>
    <div class="options">
      \${question.options.map((option) => optionHtml(question, option, record)).join('')}
    </div>
    <div class="result \${answered ? 'show' : ''}">
      <div class="result-title \${resultClass}">\${resultText}</div>
      <div class="answer-line">正确答案：<strong>\${escapeHtml(answerText)}</strong></div>
      \${question.explanation ? '<div class="explanation"><span class="explanation-label">解析</span>' + escapeHtml(question.explanation) + '</div>' : ''}
    </div>
    <div class="nav-actions">
      <button type="button" data-action="prev">上一题</button>
      <button type="button" data-action="next" class="primary">下一题</button>
      <button type="button" data-action="show">显示答案</button>
      <button type="button" data-action="retry">重做本题</button>
      \${mistake ? '<button type="button" data-action="removeWrong">移出错题本</button>' : ''}
    </div>
  \`;

  els.questionCard.querySelector('.options').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-answer]');
    if (!button) return;
    choose(question, button.dataset.answer);
  });

  els.questionCard.querySelector('.nav-actions').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    if (action === 'prev') go(-1);
    if (action === 'next') go(1);
    if (action === 'show') reveal(question);
    if (action === 'retry') retry(question);
    if (action === 'removeWrong') removeMistake(question);
  });
}

function optionHtml(question, option, record) {
  const classes = ['option'];
  if (record?.chosen === option.key) classes.push('selected');
  if (record && option.key === question.answer) classes.push('correct');
  if (record && record.chosen === option.key && option.key !== question.answer) classes.push('wrong');

  return \`
    <button type="button" class="\${classes.join(' ')}" data-answer="\${escapeAttr(option.key)}">
      <span class="key">\${escapeHtml(option.key)}</span>
      <span class="text">\${escapeHtml(option.text)}</span>
    </button>
  \`;
}

function choose(question, answer) {
  const previous = state.progress[question.id];
  const correct = answer === question.answer;
  state.progress[question.id] = {
    chosen: answer,
    correct,
    attempts: (previous?.attempts || 0) + 1,
    updatedAt: Date.now(),
  };
  if (!correct) recordMistake(question, answer);
  saveProgress();
  render();
}

function recordMistake(question, answer) {
  const previous = state.wrongBook[question.id];
  state.wrongBook[question.id] = {
    count: (previous?.count || 0) + 1,
    lastChosen: answer,
    source: 'wrong',
    updatedAt: Date.now(),
  };
  saveWrongBook();
}

function reveal(question) {
  recordRevealed(question);
  state.progress[question.id] = {
    chosen: '',
    correct: null,
    revealed: true,
    updatedAt: Date.now(),
  };
  saveProgress();
  render();
}

function recordRevealed(question) {
  if (state.wrongBook[question.id]) return;
  state.wrongBook[question.id] = {
    count: 1,
    lastChosen: '',
    source: 'reveal',
    updatedAt: Date.now(),
  };
  saveWrongBook();
}

function retry(question) {
  delete state.progress[question.id];
  saveProgress();
  render();
}

function removeMistake(question) {
  delete state.wrongBook[question.id];
  saveWrongBook();
  syncCurrent();
  render();
}

function go(offset) {
  const list = filteredQuestions();
  if (!list.length) return;
  const index = list.findIndex((question) => question.id === state.currentId);
  const next = (index + offset + list.length) % list.length;
  state.currentId = list[next].id;
  render();
}

function renderJumpGrid() {
  const list = filteredQuestions();
  els.listSummary.textContent = list.length ? list.length + ' 题' : '';
  els.jumpGrid.innerHTML = list.map((question, index) => {
    const record = state.progress[question.id];
    const classes = ['jump'];
    if (question.id === state.currentId) classes.push('current');
    if (state.wrongBook[question.id]) classes.push('mistake');
    if (record?.correct) classes.push('done-ok');
    if (record?.revealed) classes.push('revealed');
    if (record && record.correct === false && record.chosen) classes.push('done-bad');
    return '<button type="button" class="' + classes.join(' ') + '" data-id="' + escapeAttr(question.id) + '">' + displayNo(question) + '</button>';
  }).join('');

  els.jumpGrid.querySelectorAll('button[data-id]').forEach((button) => {
    button.addEventListener('click', () => {
      state.currentId = button.dataset.id;
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(value) {
  return escapeHtml(value).replace(new RegExp(String.fromCharCode(96), 'g'), '&#96;');
}

function displayNo(question) {
  return question.globalNo || QUESTIONS.findIndex((item) => item.id === question.id) + 1;
}
</script>
</body>
</html>
`;
}

const markdown = fs.readFileSync(sourcePath, 'utf8');
const questions = sectionize(markdown)
  .flatMap(parseSection)
  .map((question, index) => ({
    ...question,
    sourceNo: question.no,
    globalNo: index + 1,
  }));
const choiceCount = questions.filter((question) => question.type === 'choice').length;
const tfCount = questions.filter((question) => question.type === 'tf').length;

fs.writeFileSync(outputPath, buildHtml(questions), 'utf8');

console.log(`Wrote ${outputPath}`);
console.log(`Questions: ${questions.length} (${choiceCount} choice, ${tfCount} true/false)`);
for (const [chapter, count] of Object.entries(groupCounts(questions))) {
  console.log(`- ${chapter}: ${count}`);
}

function groupCounts(questions) {
  return questions.reduce((counts, question) => {
    counts[question.chapter] = (counts[question.chapter] || 0) + 1;
    return counts;
  }, {});
}
