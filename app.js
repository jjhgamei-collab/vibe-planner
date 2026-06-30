const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const STORAGE_KEYS = {
  notes: "bluePlanner.notes",
  codeNotes: "bluePlanner.codeNotes",
  pomodoroCount: "bluePlanner.pomodoroCount",
  settings: "bluePlanner.settings",
};

let notes = loadJson(STORAGE_KEYS.notes, []);
let codeNotes = loadJson(STORAGE_KEYS.codeNotes, []);
let editingNoteId = null;
let editingCodeId = null;
let imageDb = null;
let imageCache = [];

const settings = {
  autoSwitch: true,
  sound: true,
  ...loadJson(STORAGE_KEYS.settings, {}),
};

const timerState = {
  total: 25 * 60,
  remaining: 25 * 60,
  interval: null,
  running: false,
};

const pomodoroState = {
  mode: "focus",
  round: Number(localStorage.getItem(STORAGE_KEYS.pomodoroCount) || 0) % 4,
  completedToday: Number(localStorage.getItem(STORAGE_KEYS.pomodoroCount) || 0),
  remaining: 25 * 60,
  interval: null,
  running: false,
};

window.addEventListener("DOMContentLoaded", async () => {
  setToday();
  bindNavigation();
  bindTimer();
  bindPomodoro();
  bindNotes();
  bindCodeNotes();
  bindSettings();
  await initImageDb();
  bindGallery();
  renderAll();
});

function loadJson(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function uid() {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
}

function setToday() {
  const formatter = new Intl.DateTimeFormat("ko-KR", {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
  });
  $("#todayText").textContent = formatter.format(new Date());
}

function bindNavigation() {
  $$(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });

  $$('[data-go]').forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.go));
  });
}

function switchView(viewName) {
  const titles = {
    dashboard: "대시보드",
    timer: "타이머",
    notes: "학습노트",
    code: "코드노트",
    gallery: "이미지 갤러리",
    settings: "설정",
  };

  $$(".nav-btn").forEach((btn) => btn.classList.toggle("active", btn.dataset.view === viewName));
  $$(".view").forEach((view) => view.classList.remove("active"));
  $(`#${viewName}View`).classList.add("active");
  $("#pageTitle").textContent = titles[viewName] || "대시보드";
}

function formatTime(totalSeconds) {
  const minutes = Math.floor(totalSeconds / 60).toString().padStart(2, "0");
  const seconds = Math.max(0, totalSeconds % 60).toString().padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("show"), 2200);
}

function notifyDone(message) {
  showToast(message);
  if (settings.sound) {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.frequency.value = 820;
    oscillator.connect(gain);
    gain.connect(ctx.destination);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    oscillator.start();
    oscillator.stop(ctx.currentTime + 0.18);
  }
}

function bindTimer() {
  $("#timerStartBtn").addEventListener("click", () => {
    if (timerState.running) return;
    if (timerState.remaining <= 0) setTimerFromInputs();
    timerState.running = true;
    timerState.interval = setInterval(() => {
      timerState.remaining -= 1;
      renderTimer();
      if (timerState.remaining <= 0) {
        clearInterval(timerState.interval);
        timerState.running = false;
        notifyDone("타이머가 종료되었습니다.");
      }
    }, 1000);
  });

  $("#timerPauseBtn").addEventListener("click", () => {
    clearInterval(timerState.interval);
    timerState.running = false;
  });

  $("#timerResetBtn").addEventListener("click", () => {
    clearInterval(timerState.interval);
    timerState.running = false;
    setTimerFromInputs();
    renderTimer();
  });

  ["#timerMinutes", "#timerSeconds"].forEach((id) => {
    $(id).addEventListener("change", () => {
      if (!timerState.running) {
        setTimerFromInputs();
        renderTimer();
      }
    });
  });
}

function setTimerFromInputs() {
  const minutes = Math.max(0, Number($("#timerMinutes").value || 0));
  const seconds = Math.min(59, Math.max(0, Number($("#timerSeconds").value || 0)));
  timerState.total = minutes * 60 + seconds;
  timerState.remaining = timerState.total;
}

function renderTimer() {
  $("#timerDisplay").textContent = formatTime(timerState.remaining);
}

function bindPomodoro() {
  ["#focusMinutes", "#shortBreakMinutes", "#longBreakMinutes"].forEach((id) => {
    $(id).addEventListener("change", () => {
      if (!pomodoroState.running) resetPomodoro(false);
    });
  });

  $("#pomoStartBtn").addEventListener("click", () => {
    if (pomodoroState.running) return;
    pomodoroState.running = true;
    pomodoroState.interval = setInterval(() => {
      pomodoroState.remaining -= 1;
      renderPomodoro();
      if (pomodoroState.remaining <= 0) finishPomodoroStep();
    }, 1000);
  });

  $("#pomoPauseBtn").addEventListener("click", () => {
    clearInterval(pomodoroState.interval);
    pomodoroState.running = false;
  });

  $("#pomoNextBtn").addEventListener("click", () => finishPomodoroStep());
  $("#pomoResetBtn").addEventListener("click", () => resetPomodoro(true));
}

function getPomodoroMinutes(mode) {
  if (mode === "focus") return Number($("#focusMinutes").value || 25);
  if (mode === "short") return Number($("#shortBreakMinutes").value || 5);
  return Number($("#longBreakMinutes").value || 15);
}

function finishPomodoroStep() {
  clearInterval(pomodoroState.interval);
  pomodoroState.running = false;

  if (pomodoroState.mode === "focus") {
    pomodoroState.completedToday += 1;
    pomodoroState.round = pomodoroState.completedToday % 4;
    localStorage.setItem(STORAGE_KEYS.pomodoroCount, String(pomodoroState.completedToday));
    pomodoroState.mode = pomodoroState.round === 0 ? "long" : "short";
    notifyDone("집중 시간이 끝났습니다. 휴식하세요.");
  } else {
    pomodoroState.mode = "focus";
    notifyDone("휴식이 끝났습니다. 다시 집중하세요.");
  }

  pomodoroState.remaining = getPomodoroMinutes(pomodoroState.mode) * 60;
  renderAll();

  if (settings.autoSwitch) $("#pomoStartBtn").click();
}

function resetPomodoro(fullReset) {
  clearInterval(pomodoroState.interval);
  pomodoroState.running = false;
  pomodoroState.mode = "focus";
  pomodoroState.remaining = getPomodoroMinutes("focus") * 60;
  if (fullReset) {
    pomodoroState.round = 0;
  }
  renderPomodoro();
}

function renderPomodoro() {
  const modeTitle = {
    focus: "집중 시간",
    short: "짧은 휴식",
    long: "긴 휴식",
  };
  $("#pomodoroDisplay").textContent = formatTime(pomodoroState.remaining);
  $("#pomodoroMode").textContent = modeTitle[pomodoroState.mode];
  $("#pomodoroRound").textContent = `${pomodoroState.round} / 4`;
}

function bindNotes() {
  $("#noteBody").addEventListener("input", renderMarkdownPreview);
  $("#saveNoteBtn").addEventListener("click", saveNote);
  $("#clearNoteBtn").addEventListener("click", clearNoteForm);
  $("#noteSearch").addEventListener("input", renderNotes);
}

function saveNote() {
  const title = $("#noteTitle").value.trim() || "제목 없는 노트";
  const body = $("#noteBody").value.trim();
  if (!body) return showToast("노트 내용을 입력하세요.");

  const payload = { title, body, updatedAt: new Date().toISOString() };
  if (editingNoteId) {
    notes = notes.map((note) => (note.id === editingNoteId ? { ...note, ...payload } : note));
    showToast("노트를 수정했습니다.");
  } else {
    notes.unshift({ id: uid(), createdAt: new Date().toISOString(), ...payload });
    showToast("노트를 저장했습니다.");
  }
  saveJson(STORAGE_KEYS.notes, notes);
  clearNoteForm();
  renderAll();
}

function clearNoteForm() {
  editingNoteId = null;
  $("#noteTitle").value = "";
  $("#noteBody").value = "";
  renderMarkdownPreview();
}

function renderMarkdownPreview() {
  const text = $("#noteBody").value;
  const preview = $("#markdownPreview");
  preview.innerHTML = text.trim() ? parseMarkdown(text) : "마크다운을 입력하면 여기에 미리보기가 표시됩니다.";
  preview.classList.toggle("empty", !text.trim());
}

function escapeHtml(value) {
  return value.replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[char]));
}

function parseMarkdown(markdown) {
  const lines = escapeHtml(markdown).split("\n");
  let html = "";
  let inList = false;
  let inCode = false;
  let codeBuffer = [];

  lines.forEach((line) => {
    if (line.trim().startsWith("```")) {
      if (!inCode) {
        inCode = true;
        codeBuffer = [];
      } else {
        html += `<pre><code>${codeBuffer.join("\n")}</code></pre>`;
        inCode = false;
      }
      return;
    }

    if (inCode) {
      codeBuffer.push(line);
      return;
    }

    const linked = line
      .replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>")
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\[(.*?)\]\((https?:\/\/[^\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');

    if (/^###\s/.test(line)) html += `<h3>${linked.replace(/^###\s/, "")}</h3>`;
    else if (/^##\s/.test(line)) html += `<h2>${linked.replace(/^##\s/, "")}</h2>`;
    else if (/^#\s/.test(line)) html += `<h1>${linked.replace(/^#\s/, "")}</h1>`;
    else if (/^>\s/.test(line)) html += `<blockquote>${linked.replace(/^>\s/, "")}</blockquote>`;
    else if (/^- \[ \]\s/.test(line)) html += `<p><input type="checkbox" disabled /> ${linked.replace(/^- \[ \]\s/, "")}</p>`;
    else if (/^- \[x\]\s/i.test(line)) html += `<p><input type="checkbox" checked disabled /> ${linked.replace(/^- \[x\]\s/i, "")}</p>`;
    else if (/^-\s/.test(line)) {
      if (!inList) {
        html += "<ul>";
        inList = true;
      }
      html += `<li>${linked.replace(/^-\s/, "")}</li>`;
    } else {
      if (inList) {
        html += "</ul>";
        inList = false;
      }
      html += line.trim() ? `<p>${linked}</p>` : "<br />";
    }
  });

  if (inList) html += "</ul>";
  if (inCode) html += `<pre><code>${codeBuffer.join("\n")}</code></pre>`;
  return html;
}

function renderNotes() {
  const query = $("#noteSearch")?.value?.toLowerCase() || "";
  const target = $("#notesList");
  const filtered = notes.filter((note) => `${note.title} ${note.body}`.toLowerCase().includes(query));

  if (!filtered.length) {
    target.className = "item-list empty";
    target.textContent = "저장된 노트가 없습니다.";
    return;
  }

  target.className = "item-list";
  target.innerHTML = filtered.map((note) => `
    <article class="item-card">
      <h4>${escapeHtml(note.title)}</h4>
      <p>${new Date(note.updatedAt).toLocaleString("ko-KR")}</p>
      <div class="item-actions">
        <button class="secondary-btn" onclick="editNote('${note.id}')">수정</button>
        <button class="ghost-btn" onclick="deleteNote('${note.id}')">삭제</button>
      </div>
    </article>
  `).join("");
}

window.editNote = (id) => {
  const note = notes.find((item) => item.id === id);
  if (!note) return;
  editingNoteId = id;
  $("#noteTitle").value = note.title;
  $("#noteBody").value = note.body;
  renderMarkdownPreview();
  switchView("notes");
};

window.deleteNote = (id) => {
  notes = notes.filter((note) => note.id !== id);
  saveJson(STORAGE_KEYS.notes, notes);
  renderAll();
  showToast("노트를 삭제했습니다.");
};

function bindCodeNotes() {
  $("#saveCodeBtn").addEventListener("click", saveCodeNote);
  $("#copyCodeBtn").addEventListener("click", () => copyText($("#codeBody").value));
  $("#clearCodeBtn").addEventListener("click", clearCodeForm);
  $("#codeSearch").addEventListener("input", renderCodeNotes);
}

function saveCodeNote() {
  const title = $("#codeTitle").value.trim() || "제목 없는 코드";
  const language = $("#codeLanguage").value;
  const body = $("#codeBody").value.trim();
  if (!body) return showToast("코드 내용을 입력하세요.");

  const payload = { title, language, body, updatedAt: new Date().toISOString() };
  if (editingCodeId) {
    codeNotes = codeNotes.map((code) => (code.id === editingCodeId ? { ...code, ...payload } : code));
    showToast("코드노트를 수정했습니다.");
  } else {
    codeNotes.unshift({ id: uid(), createdAt: new Date().toISOString(), ...payload });
    showToast("코드노트를 저장했습니다.");
  }
  saveJson(STORAGE_KEYS.codeNotes, codeNotes);
  clearCodeForm();
  renderAll();
}

function clearCodeForm() {
  editingCodeId = null;
  $("#codeTitle").value = "";
  $("#codeLanguage").value = "HTML";
  $("#codeBody").value = "";
}

function renderCodeNotes() {
  const query = $("#codeSearch")?.value?.toLowerCase() || "";
  const target = $("#codeList");
  const filtered = codeNotes.filter((code) => `${code.title} ${code.language}`.toLowerCase().includes(query));

  if (!filtered.length) {
    target.className = "item-list empty";
    target.textContent = "저장된 코드노트가 없습니다.";
    return;
  }

  target.className = "item-list";
  target.innerHTML = filtered.map((code) => `
    <article class="item-card">
      <h4>${escapeHtml(code.title)}</h4>
      <p>${escapeHtml(code.language)} · ${new Date(code.updatedAt).toLocaleString("ko-KR")}</p>
      <div class="item-actions">
        <button class="secondary-btn" onclick="editCode('${code.id}')">수정</button>
        <button class="ghost-btn" onclick="copySavedCode('${code.id}')">복사</button>
        <button class="ghost-btn" onclick="deleteCode('${code.id}')">삭제</button>
      </div>
    </article>
  `).join("");
}

window.editCode = (id) => {
  const code = codeNotes.find((item) => item.id === id);
  if (!code) return;
  editingCodeId = id;
  $("#codeTitle").value = code.title;
  $("#codeLanguage").value = code.language;
  $("#codeBody").value = code.body;
  switchView("code");
};

window.copySavedCode = (id) => {
  const code = codeNotes.find((item) => item.id === id);
  if (code) copyText(code.body);
};

window.deleteCode = (id) => {
  codeNotes = codeNotes.filter((code) => code.id !== id);
  saveJson(STORAGE_KEYS.codeNotes, codeNotes);
  renderAll();
  showToast("코드노트를 삭제했습니다.");
};

async function copyText(text) {
  if (!text.trim()) return showToast("복사할 코드가 없습니다.");
  await navigator.clipboard.writeText(text);
  showToast("클립보드에 복사했습니다.");
}

function initImageDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("BlueStudyPlannerDB", 1);
    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains("images")) {
        db.createObjectStore("images", { keyPath: "id" });
      }
    };
    request.onsuccess = async (event) => {
      imageDb = event.target.result;
      imageCache = await getImages();
      resolve();
    };
    request.onerror = () => reject(request.error);
  });
}

function storeImage(record) {
  return new Promise((resolve, reject) => {
    const tx = imageDb.transaction("images", "readwrite");
    tx.objectStore("images").put(record);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

function getImages() {
  return new Promise((resolve, reject) => {
    const tx = imageDb.transaction("images", "readonly");
    const request = tx.objectStore("images").getAll();
    request.onsuccess = () => resolve(request.result.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    request.onerror = () => reject(request.error);
  });
}

function deleteImageFromDb(id) {
  return new Promise((resolve, reject) => {
    const tx = imageDb.transaction("images", "readwrite");
    tx.objectStore("images").delete(id);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

function clearImagesDb() {
  return new Promise((resolve, reject) => {
    const tx = imageDb.transaction("images", "readwrite");
    tx.objectStore("images").clear();
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

function bindGallery() {
  $("#uploadImageBtn").addEventListener("click", uploadImages);
  $("#closeModalBtn").addEventListener("click", () => $("#imageModal").close());
}

async function uploadImages() {
  const files = [...$("#imageInput").files];
  if (!files.length) return showToast("저장할 이미지를 선택하세요.");

  const title = $("#imageTitle").value.trim();
  const description = $("#imageDescription").value.trim();

  for (const file of files) {
    if (!file.type.startsWith("image/")) continue;
    const record = {
      id: uid(),
      title: title || file.name,
      description,
      file,
      mimeType: file.type,
      createdAt: new Date().toISOString(),
    };
    await storeImage(record);
  }

  $("#imageInput").value = "";
  $("#imageTitle").value = "";
  $("#imageDescription").value = "";
  imageCache = await getImages();
  renderAll();
  showToast("이미지를 저장했습니다.");
}

function imageUrl(file) {
  return URL.createObjectURL(file);
}

function renderGallery() {
  const target = $("#galleryGrid");
  if (!imageCache.length) {
    target.className = "gallery-grid empty";
    target.textContent = "저장된 이미지가 없습니다.";
    return;
  }

  target.className = "gallery-grid";
  target.innerHTML = imageCache.map((image) => {
    const url = imageUrl(image.file);
    return `
      <article class="gallery-card">
        <img src="${url}" alt="${escapeHtml(image.title)}" onclick="openImageModal('${image.id}')" />
        <div class="gallery-content">
          <h4>${escapeHtml(image.title)}</h4>
          <p>${escapeHtml(image.description || "설명 없음")}</p>
          <button class="ghost-btn" onclick="deleteImage('${image.id}')">삭제</button>
        </div>
      </article>
    `;
  }).join("");
}

window.openImageModal = (id) => {
  const image = imageCache.find((item) => item.id === id);
  if (!image) return;
  $("#modalImage").src = imageUrl(image.file);
  $("#modalTitle").textContent = image.title;
  $("#modalDescription").textContent = image.description || "설명 없음";
  $("#imageModal").showModal();
};

window.deleteImage = async (id) => {
  await deleteImageFromDb(id);
  imageCache = await getImages();
  renderAll();
  showToast("이미지를 삭제했습니다.");
};

function bindSettings() {
  $("#autoSwitchToggle").checked = settings.autoSwitch;
  $("#soundToggle").checked = settings.sound;

  $("#autoSwitchToggle").addEventListener("change", (event) => {
    settings.autoSwitch = event.target.checked;
    saveJson(STORAGE_KEYS.settings, settings);
  });

  $("#soundToggle").addEventListener("change", (event) => {
    settings.sound = event.target.checked;
    saveJson(STORAGE_KEYS.settings, settings);
  });

  $("#resetAllBtn").addEventListener("click", async () => {
    const ok = confirm("모든 노트, 코드노트, 이미지, 설정을 삭제할까요?");
    if (!ok) return;
    localStorage.clear();
    await clearImagesDb();
    notes = [];
    codeNotes = [];
    imageCache = [];
    pomodoroState.completedToday = 0;
    pomodoroState.round = 0;
    renderAll();
    showToast("모든 데이터를 삭제했습니다.");
  });
}

function renderDashboard() {
  $("#dashPomodoroCount").textContent = pomodoroState.completedToday;
  $("#dashNoteCount").textContent = notes.length;
  $("#dashCodeCount").textContent = codeNotes.length;
  $("#dashImageCount").textContent = imageCache.length;

  const target = $("#recentNotes");
  if (!notes.length) {
    target.className = "mini-list empty";
    target.textContent = "아직 저장된 노트가 없습니다.";
    return;
  }
  target.className = "mini-list";
  target.innerHTML = notes.slice(0, 3).map((note) => `
    <article class="item-card">
      <h4>${escapeHtml(note.title)}</h4>
      <p>${new Date(note.updatedAt).toLocaleString("ko-KR")}</p>
    </article>
  `).join("");
}

function renderAll() {
  renderTimer();
  renderPomodoro();
  renderMarkdownPreview();
  renderNotes();
  renderCodeNotes();
  renderGallery();
  renderDashboard();
}
