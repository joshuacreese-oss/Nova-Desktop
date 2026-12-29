
/* ============================================================
   NOVA V23 — INTEGRATED AI WORKSTATION

   PRESERVED:
   - Online AI + Offline WebLLM
   - Persistent conversations
   - Memory 2.0
   - Voice input and output
   - PDF, TXT, Markdown notebook sources
   - Image captioning
   - Holographic Lab
   - 3D Viewer and private model library
   - Supabase authentication
   - Projects, tasks and approvals

   V23 ADDITIONS:
   - Actual webpage extraction through backend
   - Persistent Notebook conversations
   - Improved source tracking and information
   - Notification center
   - Browser notification permissions
   - Local task reminder support
   - V22 storage compatibility
============================================================ */

const NOVA_CONFIG = {
  version: "23.0",

  supabaseUrl: "https://rawnqjfpeuyncssppumk.supabase.co",
  supabaseKey: "sb_publishable_oOlwe8T3nIqeXkhAo1IWuw_T7aEKMWQ",

  backendUrl: "https://nova-3d-backbend.onrender.com",

  model: "Qwen2.5-0.5B-Instruct-q4f16_1-MLC",
  fallbackModel: "SmolLM2-360M-Instruct-q4f16_1-MLC",

  // Preserve existing V22 data.
  storagePrefix: "nova_v22_",

  autoSpeak: true,
  maxHistory: 100,
  maxMemory: 100,
  maxNotebookCharacters: 45000,
  maxSourceCharacters: 30000
};

const STORAGE = {
  messages: NOVA_CONFIG.storagePrefix + "messages",
  conversations: NOVA_CONFIG.storagePrefix + "conversations",
  activeConversation: NOVA_CONFIG.storagePrefix + "activeConversation",
  memory: NOVA_CONFIG.storagePrefix + "memory",
  projects: NOVA_CONFIG.storagePrefix + "projects",
  tasks: NOVA_CONFIG.storagePrefix + "tasks",
  activity: NOVA_CONFIG.storagePrefix + "activity",
  approvals: NOVA_CONFIG.storagePrefix + "approvals",
  autoSpeak: NOVA_CONFIG.storagePrefix + "autoSpeak",
  notebook: NOVA_CONFIG.storagePrefix + "notebook",
  notebookMessages: NOVA_CONFIG.storagePrefix + "notebookMessages",
  notifications: NOVA_CONFIG.storagePrefix + "notifications"
};

const $ = selector => document.querySelector(selector);

const State = {
  engine: null,
  engineLoading: false,
  engineReady: false,

  supabase: null,
  session: null,

  messages: [],
  conversations: [],
  activeConversationId: null,

  memory: [],
  projects: [],
  tasks: [],
  activity: [],
  approvals: [],

  notebookSources: [],
  notebookMessages: [],
  notebookContext: "",

  notifications: [],

  autoSpeak: NOVA_CONFIG.autoSpeak,
  isSending: false,
  isListening: false,
  attachedImage: null,
  imagePipeline: null,

  activeWorkspace: "chat",
  reminderTimers: new Map()
};

/* ============================================================
   STORAGE
============================================================ */

function readStorage(key, fallback = []) {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch (error) {
    console.warn("Storage read failed:", error);
    return fallback;
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    console.error("NOVA storage error:", error);
  }
}

function loadState() {
  State.messages = readStorage(STORAGE.messages, []);
  State.conversations = readStorage(STORAGE.conversations, []);
  State.activeConversationId = readStorage(
    STORAGE.activeConversation,
    null
  );

  State.memory = readStorage(STORAGE.memory, []);
  State.projects = readStorage(STORAGE.projects, []);
  State.tasks = readStorage(STORAGE.tasks, []);
  State.activity = readStorage(STORAGE.activity, []);
  State.approvals = readStorage(STORAGE.approvals, []);

  State.notebookSources = readStorage(STORAGE.notebook, []);
  State.notebookMessages = readStorage(STORAGE.notebookMessages, []);
  State.notifications = readStorage(STORAGE.notifications, []);

  State.autoSpeak = readStorage(
    STORAGE.autoSpeak,
    NOVA_CONFIG.autoSpeak
  );

  for (const key of [
    "messages",
    "conversations",
    "memory",
    "projects",
    "tasks",
    "activity",
    "approvals",
    "notebookSources",
    "notebookMessages",
    "notifications"
  ]) {
    if (!Array.isArray(State[key])) State[key] = [];
  }

  if (!State.activeConversationId || !State.conversations.some(
    item => item.id === State.activeConversationId
  )) {
    createConversation(false);
  } else {
    const active = State.conversations.find(
      item => item.id === State.activeConversationId
    );

    State.messages = active?.messages || State.messages;
  }
}

function saveMessages() {
  State.messages = State.messages.slice(-NOVA_CONFIG.maxHistory);

  writeStorage(STORAGE.messages, State.messages);

  const conversation = State.conversations.find(
    item => item.id === State.activeConversationId
  );

  if (conversation) {
    conversation.messages = State.messages;
    conversation.updatedAt = Date.now();

    const firstUserMessage = State.messages.find(
      message => message.role === "user"
    );

    if (firstUserMessage) {
      conversation.title = firstUserMessage.content.slice(0, 42);
    }
  }

  saveConversations();
}

function saveConversations() {
  writeStorage(STORAGE.conversations, State.conversations);
  writeStorage(STORAGE.activeConversation, State.activeConversationId);
}

function saveMemory() {
  State.memory = State.memory.slice(-NOVA_CONFIG.maxMemory);
  writeStorage(STORAGE.memory, State.memory);
}

function saveNotebook() {
  writeStorage(STORAGE.notebook, State.notebookSources);
}

function saveNotebookMessages() {
  State.notebookMessages = State.notebookMessages.slice(-100);
  writeStorage(STORAGE.notebookMessages, State.notebookMessages);
}

function saveNotifications() {
  State.notifications = State.notifications.slice(0, 100);
  writeStorage(STORAGE.notifications, State.notifications);
}

/* ============================================================
   UTILITIES
============================================================ */

function makeId() {
  return crypto.randomUUID
    ? crypto.randomUUID()
    : "nova-" + Date.now() + "-" + Math.random().toString(36).slice(2);
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[character]);
}

function formatMessage(value) {
  let text = escapeHTML(value);

  // Protect code blocks before formatting normal text.
  const codeBlocks = [];

  text = text.replace(/```(?:[a-zA-Z0-9_-]+)?\n?([\s\S]*?)```/g,
    (_, code) => {
      const index = codeBlocks.length;
      codeBlocks.push(`<pre><code>${code.trim()}</code></pre>`);
      return `%%CODEBLOCK${index}%%`;
    }
  );

  text = text.replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/\*(.*?)\*/g, "<em>$1</em>");
  text = text.replace(/\n/g, "<br>");

  text = text.replace(/%%CODEBLOCK(\d+)%%/g,
    (_, index) => codeBlocks[Number(index)] || ""
  );

  return text;
}

function setStatus(text) {
  const status = $("#engineStatus");
  const coreStatus = $("#coreStatusText");

  if (status) status.textContent = text.toUpperCase();
  if (coreStatus) coreStatus.textContent = text.toUpperCase();
}

/* ============================================================
   ACTIVITY
============================================================ */

function recordActivity(action, details = "") {
  State.activity.unshift({
    id: makeId(),
    action,
    details,
    time: Date.now()
  });

  State.activity = State.activity.slice(0, 100);
  writeStorage(STORAGE.activity, State.activity);
}

/* ============================================================
   CONVERSATIONS
============================================================ */

function createConversation(render = true) {
  const conversation = {
    id: makeId(),
    title: "New conversation",
    messages: [],
    createdAt: Date.now(),
    updatedAt: Date.now()
  };

  State.conversations.unshift(conversation);
  State.activeConversationId = conversation.id;
  State.messages = [];

  saveConversations();
  writeStorage(STORAGE.messages, []);

  if (render) {
    renderChat();
    recordActivity("New conversation");
  }

  return conversation;
}

function openConversation(id) {
  const conversation = State.conversations.find(item => item.id === id);
  if (!conversation) return;

  State.activeConversationId = id;
  State.messages = conversation.messages || [];

  saveConversations();
  renderChat();
  closePanel();
}

function deleteConversation(id) {
  State.conversations = State.conversations.filter(
    item => item.id !== id
  );

  if (State.activeConversationId === id) {
    createConversation(false);
  }

  saveConversations();
  renderChat();
  showHistoryPanel();
}

/* ============================================================
   CHAT RENDERING
============================================================ */

function renderChat() {
  const chat = $("#chat");
  if (!chat) return;

  chat.innerHTML = "";

  if (!State.messages.length) {
    chat.innerHTML = `
      <div class="message assistant-message">
        <div class="message-avatar">N</div>
        <div class="message-content">
          <div class="message-name">NOVA</div>
          <div class="message-text">
            Systems initialized. How can I assist you?
          </div>
        </div>
      </div>
    `;
    return;
  }

  State.messages.forEach(message => {
    addMessageElement(message.role, message.content, false);
  });

  chat.scrollTop = chat.scrollHeight;
}

function addMessageElement(role, content, scroll = true) {
  const chat = $("#chat");
  if (!chat) return;

  const isUser = role === "user";

  const element = document.createElement("div");
  element.className = `message ${isUser ? "user-message" : "assistant-message"}`;

  element.innerHTML = `
    <div class="message-avatar">${isUser ? "U" : "N"}</div>
    <div class="message-content">
      <div class="message-name">${isUser ? "YOU" : "NOVA"}</div>
      <div class="message-text">${formatMessage(content)}</div>
    </div>
  `;

  chat.appendChild(element);

  if (scroll) chat.scrollTop = chat.scrollHeight;
}

function addMessage(role, content) {
  const message = {
    role,
    content: String(content),
    timestamp: Date.now()
  };

  State.messages.push(message);
  addMessageElement(role, content);
  saveMessages();

  return message;
}

function showTyping() {
  const chat = $("#chat");
  if (!chat) return;

  $("#novaTyping")?.remove();

  const element = document.createElement("div");
  element.id = "novaTyping";
  element.className = "message assistant-message";

  element.innerHTML = `
    <div class="message-avatar">N</div>
    <div class="message-content">
      <div class="message-name">NOVA</div>
      <div class="message-text">Processing...</div>
    </div>
  `;

  chat.appendChild(element);
  chat.scrollTop = chat.scrollHeight;
}

function removeTyping() {
  $("#novaTyping")?.remove();
}

/* ============================================================
   MEMORY 2.0
============================================================ */

function remember(text, category = "general") {
  const item = {
    id: makeId(),
    text: String(text).trim(),
    category,
    pinned: false,
    createdAt: Date.now()
  };

  if (!item.text) return;

  State.memory.unshift(item);
  saveMemory();

  recordActivity("Memory saved", item.text.slice(0, 60));

  return item;
}

function forgetMemory(query) {
  const before = State.memory.length;

  State.memory = State.memory.filter(item =>
    !item.text.toLowerCase().includes(query.toLowerCase())
  );

  saveMemory();

  return before - State.memory.length;
}

function searchMemory(query) {
  return State.memory.filter(item =>
    item.text.toLowerCase().includes(query.toLowerCase())
  );
}

function getMemoryContext() {
  return State.memory
    .slice(0, 25)
    .map(item => `- ${item.text}`)
    .join("\n");
}

function processMemoryCommand(text) {
  const value = text.trim();

  const rememberMatch = value.match(
    /^(?:nova,?\s*)?(?:remember|save to memory)\s+(?:that\s+)?(.+)$/i
  );

  if (rememberMatch) {
    remember(rememberMatch[1]);
    return "Memory saved.";
  }

  if (/^(?:nova,?\s*)?(?:show|view|list)\s+(?:my\s+)?memories$/i.test(value)) {
    if (!State.memory.length) return "Your memory is currently empty.";

    return State.memory
      .map((item, index) => `${index + 1}. ${item.text}`)
      .join("\n");
  }

  const forgetMatch = value.match(
    /^(?:nova,?\s*)?forget\s+(.+)$/i
  );

  if (forgetMatch) {
    const removed = forgetMemory(forgetMatch[1]);

    return removed
      ? `${removed} memory item(s) removed.`
      : "I couldn't find a matching memory.";
  }

  const searchMatch = value.match(
    /^(?:nova,?\s*)?search memories for\s+(.+)$/i
  );

  if (searchMatch) {
    const results = searchMemory(searchMatch[1]);

    return results.length
      ? results.map(item => item.text).join("\n")
      : "No matching memories found.";
  }

  return null;
}

function showMemoryPanel() {
  const content = State.memory.length
    ? State.memory.map(item => `
        <div class="nova-panel-item">
          <div>${escapeHTML(item.text)}</div>
          <small>${new Date(item.createdAt).toLocaleString()}</small>
          <div class="nova-panel-actions">
            <button data-memory-delete="${item.id}">Delete</button>
            <button data-memory-pin="${item.id}">
              ${item.pinned ? "Unpin" : "Pin"}
            </button>
          </div>
        </div>
      `).join("")
    : "<p>No memories saved yet.</p>";

  showPanel("Memory 2.0", `
    <p>Information NOVA has saved for future conversations.</p>
    <input id="memoryInput" placeholder="Add a memory...">
    <button id="saveMemoryBtn">Save memory</button>
    <div class="nova-panel-content">${content}</div>
  `);
}

/* ============================================================
   HISTORY PANEL
============================================================ */

function showHistoryPanel() {
  const content = State.conversations.map(item => `
    <div class="nova-panel-item">
      <strong>${escapeHTML(item.title || "New conversation")}</strong>
      <small>${new Date(item.updatedAt).toLocaleString()}</small>
      <div class="nova-panel-actions">
        <button data-conversation-open="${item.id}">Open</button>
        <button data-conversation-delete="${item.id}">Delete</button>
      </div>
    </div>
  `).join("");

  showPanel("Conversation History", `
    <button id="historyNewChatBtn">＋ New conversation</button>
    <div class="nova-panel-content">
      ${content || "<p>No saved conversations.</p>"}
    </div>
  `);
}

/* ============================================================
   PANELS
============================================================ */

function showPanel(title, content) {
  closePanel();

  const overlay = document.createElement("div");
  overlay.className = "nova-overlay";
  overlay.id = "novaOverlay";

  const panel = document.createElement("section");
  panel.className = "nova-panel";
  panel.id = "novaPanel";

  panel.innerHTML = `
    <div class="nova-panel-header">
      <h2>${escapeHTML(title)}</h2>
      <button class="nova-panel-close" id="closeNovaPanel">×</button>
    </div>
    <div class="nova-panel-content">${content}</div>
  `;

  document.body.append(overlay, panel);

  overlay.addEventListener("click", closePanel);
  $("#closeNovaPanel")?.addEventListener("click", closePanel);
}

function closePanel() {
  $("#novaOverlay")?.remove();
  $("#novaPanel")?.remove();
}

/* ============================================================
   WORKSPACE NAVIGATION
============================================================ */

function switchWorkspace(workspace) {
  State.activeWorkspace = workspace;

  const chatWorkspace = $("#chatWorkspace");
  const notebookWorkspace = $("#notebookWorkspace");
  const notificationWorkspace = $("#notificationWorkspace");

  if (chatWorkspace) chatWorkspace.hidden = workspace !== "chat";
  if (notebookWorkspace) notebookWorkspace.hidden = workspace !== "notebook";

  if (notificationWorkspace) {
    notificationWorkspace.hidden = workspace !== "notifications";
  }

  document.querySelectorAll(".side-icon").forEach(button => {
    button.classList.remove("active");
  });

  const activeButtons = {
    chat: "#chatNavBtn",
    notebook: "#notebookNavBtn",
    notifications: "#notificationNavBtn"
  };

  if (activeButtons[workspace]) {
    $(activeButtons[workspace])?.classList.add("active");
  }

  if (workspace === "notifications") {
    renderNotifications();
  }
}

/* ============================================================
   SUPABASE AUTHENTICATION
============================================================ */

async function initializeSupabase() {
  try {
    const { createClient } = await import(
      "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm"
    );

    State.supabase = createClient(
      NOVA_CONFIG.supabaseUrl,
      NOVA_CONFIG.supabaseKey
    );

    const { data } = await State.supabase.auth.getSession();
    State.session = data.session;

    State.supabase.auth.onAuthStateChange((_event, session) => {
      State.session = session;
      updateAccountStatus();
    });

    updateAccountStatus();

  } catch (error) {
    console.error("Supabase initialization failed:", error);
    setStatus("Offline mode");
  }
}

function updateAccountStatus() {
  const status = $("#engineStatus");

  if (State.session?.user) {
    if (status) status.textContent = "ACCOUNT CONNECTED";
  }
}

async function signIn(email, password) {
  if (!State.supabase) throw new Error("Account service unavailable.");

  const { data, error } = await State.supabase.auth.signInWithPassword({
    email,
    password
  });

  if (error) throw error;

  State.session = data.session;
  updateAccountStatus();

  return data;
}

async function signUp(email, password) {
  if (!State.supabase) throw new Error("Account service unavailable.");

  const { data, error } = await State.supabase.auth.signUp({
    email,
    password
  });

  if (error) throw error;

  return data;
}

async function signOut() {
  if (!State.supabase) return;

  const { error } = await State.supabase.auth.signOut();
  if (error) throw error;

  State.session = null;
  updateAccountStatus();
}

async function backendRequest(path, options = {}) {
  if (!State.session?.access_token) {
    throw new Error("Sign in to use this account feature.");
  }

  const headers = new Headers(options.headers || {});

  headers.set(
    "Authorization",
    `Bearer ${State.session.access_token}`
  );

  if (!(options.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(
    NOVA_CONFIG.backendUrl + path,
    {
      ...options,
      headers
    }
  );

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      data.error || data.message || `Request failed (${response.status})`
    );
  }

  return data;
}

/* ============================================================
   ACCOUNT AND PRIVATE 3D LIBRARY
============================================================ */

function showAccountPanel() {
  const signedIn = Boolean(State.session?.user);

  showPanel("NOVA Account", `
    ${
      signedIn
        ? `
          <p>Signed in as ${escapeHTML(State.session.user.email)}</p>
          <button id="signOutBtn">Sign out</button>
          <hr>
          <h3>Private 3D Library</h3>
          <input type="file" id="modelUploadInput" accept=".glb,.gltf,.obj,.stl">
          <button id="uploadModelBtn">Upload model</button>
          <button id="refreshModelsBtn">Refresh library</button>
          <div id="modelLibraryList">Load your library to view models.</div>
        `
        : `
          <p>Sign in to access your private NOVA account and 3D library.</p>
          <input id="accountEmail" type="email" placeholder="Email">
          <input id="accountPassword" type="password" placeholder="Password">
          <div class="nova-panel-actions">
            <button id="signInBtn">Sign in</button>
            <button id="signUpBtn">Create account</button>
          </div>
        `
    }
  `);
}

async function loadModels() {
  const result = await backendRequest("/api/models");
  const models = result.models || result.data || [];

  const container = $("#modelLibraryList");
  if (!container) return;

  if (!models.length) {
    container.innerHTML = "<p>No 3D models found.</p>";
    return;
  }

  container.innerHTML = models.map(model => `
    <div class="nova-panel-item">
      <strong>${escapeHTML(model.name || model.filename || "3D model")}</strong>
      <div class="nova-panel-actions">
        <button data-model-open="${escapeHTML(model.id)}">Open</button>
        <button data-model-delete="${escapeHTML(model.id)}">Delete</button>
      </div>
    </div>
  `).join("");
}

async function uploadModel() {
  const input = $("#modelUploadInput");
  const file = input?.files?.[0];

  if (!file) {
    alert("Choose a model first.");
    return;
  }

  const formData = new FormData();
  formData.append("model", file);

  await backendRequest("/api/models/upload", {
    method: "POST",
    body: formData
  });

  alert("Model uploaded.");
  await loadModels();
}

async function openStoredModel(id) {
  const result = await backendRequest(
    `/api/models/${encodeURIComponent(id)}/open`
  );

  const url = result.signedUrl || result.signed_url || result.url;

  if (!url) throw new Error("The model URL was not returned.");

  open3DViewer(url);
}

async function deleteStoredModel(id) {
  if (!confirm("Delete this model from your library?")) return;

  await backendRequest(
    `/api/models/${encodeURIComponent(id)}`,
    { method: "DELETE" }
  );

  await loadModels();
}

/* ============================================================
   3D VIEWER
============================================================ */

function open3DViewer(url = "") {
  showPanel("NOVA 3D Viewer", `
    <p>Load a 3D model using an HTTPS model URL.</p>
    <input id="modelUrlInput" type="url"
      placeholder="https://example.com/model.glb"
      value="${escapeHTML(url)}">
    <button id="load3DModelBtn">Load model</button>
    <div id="modelViewerContainer"></div>
  `);

  if (url) {
    setTimeout(() => display3DModel(url), 100);
  }
}

function display3DModel(url) {
  if (!/^https:\/\//i.test(url)) {
    alert("Use a secure HTTPS model URL.");
    return;
  }

  const container = $("#modelViewerContainer");
  if (!container) return;

  const viewer = document.createElement("model-viewer");

  viewer.setAttribute("src", url);
  viewer.setAttribute("camera-controls", "");
  viewer.setAttribute("auto-rotate", "");
  viewer.setAttribute("shadow-intensity", "1");
  viewer.setAttribute("ar", "");

  container.replaceChildren(viewer);
}

/* ============================================================
   HOLOGRAPHIC LAB
============================================================ */

function showHolographicLab() {
  showPanel("NOVA Holographic Lab", `
    <p>Describe what you want NOVA to help create.</p>
    <textarea id="labPrompt" rows="4"
      placeholder="Describe your project, scene or 3D concept..."></textarea>
    <button id="generateLabBtn">Generate</button>
    <div id="labOutput"></div>
  `);
}

async function generateLabContent() {
  const prompt = $("#labPrompt")?.value.trim();
  const output = $("#labOutput");

  if (!prompt || !output) return;

  output.textContent = "Generating...";

  try {
    const result = await backendRequest("/api/generate/text", {
      method: "POST",
      body: JSON.stringify({ prompt })
    });

    output.textContent = result.text || "No text was returned.";
    recordActivity("Holographic Lab generation", prompt.slice(0, 60));

  } catch (error) {
    output.textContent = error.message;
  }
}

/* ============================================================
   OFFLINE WEBLLM
============================================================ */

async function initializeLocalAI() {
  if (State.engineReady || State.engineLoading) return;

  State.engineLoading = true;
  setStatus("Loading offline AI");

  try {
    const webllm = await import(
      "https://esm.run/@mlc-ai/web-llm"
    );

    const initProgressCallback = progress => {
      const text = progress.text || "Loading offline AI";
      setStatus(text.slice(0, 28));
    };

    try {
      State.engine = await webllm.CreateMLCEngine(
        NOVA_CONFIG.model,
        { initProgressCallback }
      );
    } catch (firstError) {
      console.warn("Primary model failed. Trying fallback.", firstError);

      State.engine = await webllm.CreateMLCEngine(
        NOVA_CONFIG.fallbackModel,
        { initProgressCallback }
      );
    }

    State.engineReady = true;
    setStatus("Offline AI ready");

  } catch (error) {
    console.error("WebLLM initialization failed:", error);
    setStatus("Online AI available");
  } finally {
    State.engineLoading = false;
  }
}

async function getOfflineResponse(prompt) {
  if (!State.engineReady) {
    await initializeLocalAI();
  }

  if (!State.engine) {
    throw new Error(
      "Offline AI could not load. Check browser WebGPU support or sign in for online AI."
    );
  }

  // The current user prompt is already in State.messages.
  // Do not append it a second time.
  const history = State.messages.slice(-12).map(message => ({
    role: message.role,
    content: message.content
  }));

  const systemPrompt = `
You are NOVA, a personal AI assistant.

Personality:
- Intelligent, composed and natural.
- Clear and helpful.
- Explain difficult topics step by step when appropriate.
- Use conversation history and relevant saved memory.
- Never invent facts when uncertain.

Saved memory:
${getMemoryContext()}

Notebook context:
${State.notebookContext.slice(0, NOVA_CONFIG.maxNotebookCharacters)}
`;

  const response = await State.engine.chat.completions.create({
    messages: [
      { role: "system", content: systemPrompt },
      ...history
    ],
    temperature: 0.7,
    max_tokens: 900
  });

  return response.choices?.[0]?.message?.content ||
    "I couldn't generate a response.";
}

/* ============================================================
   ONLINE AI
============================================================ */

async function getOnlineResponse(prompt, options = {}) {
  if (!State.session?.access_token) {
    throw new Error("No signed-in account.");
  }

  const result = await backendRequest("/api/chat", {
    method: "POST",
    body: JSON.stringify({
      message: prompt,
      messages: options.messages || State.messages.slice(-14),
      memoryContext: getMemoryContext(),
      notebookContext: options.notebookContext ?? State.notebookContext,
      conversationId: State.activeConversationId
    })
  });

  const responseText =
    result.reply ||
    result.response ||
    result.message ||
    result.text ||
    result.content;

  if (typeof responseText !== "string" || !responseText.trim()) {
    throw new Error("The online service returned an empty response.");
  }

  return {
    text: responseText,
    citations: result.citations || [],
    searchedWeb: Boolean(result.searchedWeb || result.webSearchUsed)
  };
}

function appendCitations(result) {
  let response = result.text;

  if (result.searchedWeb) {
    response += "\n\nWEB SEARCH USED";
  }

  if (result.citations?.length) {
    response += "\n\nSources:\n";

    response += result.citations.map(citation => {
      if (typeof citation === "string") return citation;

      return citation.title
        ? `${citation.title}: ${citation.url || ""}`
        : citation.url || "";
    }).join("\n");
  }

  return response;
}

/* ============================================================
   MAIN CHAT
============================================================ */

async function sendMessage() {
  if (State.isSending) return;

  const input = $("#prompt");
  if (!input) return;

  const prompt = input.value.trim();

  if (!prompt && !State.attachedImage) return;

  State.isSending = true;

  const finalPrompt = State.attachedImage
    ? `${prompt || "Describe this image."}\n\nImage description: ${State.attachedImage}`
    : prompt;

  input.value = "";
  input.style.height = "auto";

  addMessage("user", finalPrompt);

  const memoryResult = processMemoryCommand(finalPrompt);

  if (memoryResult) {
    addMessage("assistant", memoryResult);
    speak(memoryResult);

    State.isSending = false;
    State.attachedImage = null;
    setStatus("Ready");
    return;
  }

  showTyping();
  setStatus("Thinking");

  try {
    let response;
    let online = false;

    if (State.session?.access_token) {
      try {
        const result = await getOnlineResponse(finalPrompt);
        response = appendCitations(result);
        online = true;

      } catch (onlineError) {
        console.warn("Online AI unavailable; trying offline.", onlineError);
        response = await getOfflineResponse(finalPrompt);
      }
    } else {
      response = await getOfflineResponse(finalPrompt);
    }

    removeTyping();
    addMessage("assistant", response);

    setStatus(online ? "Online AI" : "Offline AI");
    speak(response);

    recordActivity(
      "Chat response",
      online ? "Online AI" : "Offline AI"
    );

  } catch (error) {
    removeTyping();

    const message = "I couldn't complete that request. " + error.message;

    addMessage("assistant", message);
    setStatus("System error");

  } finally {
    State.isSending = false;
    State.attachedImage = null;
  }
}

/* ============================================================
   VOICE OUTPUT
============================================================ */

function speak(text) {
  if (!State.autoSpeak || !("speechSynthesis" in window)) return;

  window.speechSynthesis.cancel();

  const cleanText = String(text)
    .replace(/https?:\/\/\S+/g, "link")
    .replace(/```[\s\S]*?```/g, "code block")
    .replace(/\*\*/g, "");

  const utterance = new SpeechSynthesisUtterance(cleanText);

  utterance.rate = 1;
  utterance.pitch = 1;
  utterance.volume = 1;

  const voices = speechSynthesis.getVoices();

  const preferredVoice = voices.find(voice =>
    /Google US English|Microsoft Aria|English/i.test(voice.name)
  );

  if (preferredVoice) utterance.voice = preferredVoice;

  speechSynthesis.speak(utterance);
}

function toggleAutoSpeak() {
  State.autoSpeak = !State.autoSpeak;
  writeStorage(STORAGE.autoSpeak, State.autoSpeak);

  alert(
    State.autoSpeak
      ? "Automatic voice responses enabled."
      : "Automatic voice responses disabled."
  );
}

/* ============================================================
   VOICE INPUT
============================================================ */

function startVoiceInput() {
  const SpeechRecognition =
    window.SpeechRecognition ||
    window.webkitSpeechRecognition;

  if (!SpeechRecognition) {
    alert("Voice recognition is not supported by this browser.");
    return;
  }

  if (State.isListening) return;

  const recognition = new SpeechRecognition();

  recognition.lang = "en-US";
  recognition.continuous = false;
  recognition.interimResults = false;

  State.isListening = true;
  setStatus("Listening");

  recognition.onresult = event => {
    const transcript = event.results[0][0].transcript;
    const input = $("#prompt");

    if (input) {
      input.value = transcript;
      input.focus();
    }
  };

  recognition.onerror = event => {
    console.error("Voice input error:", event.error);
  };

  recognition.onend = () => {
    State.isListening = false;
    setStatus("Ready");
  };

  recognition.start();
}

/* ============================================================
   IMAGE UNDERSTANDING
============================================================ */

async function analyzeImage(file) {
  if (!file) return;

  setStatus("Analyzing image");

  let imageURL;

  try {
    if (!State.imagePipeline) {
      const transformers = await import(
        "https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.2"
      );

      State.imagePipeline = await transformers.pipeline(
        "image-to-text",
        "Xenova/vit-gpt2-image-captioning"
      );
    }

    imageURL = URL.createObjectURL(file);

    const result = await State.imagePipeline(imageURL);

    const description =
      result?.[0]?.generated_text ||
      "Image analysis completed, but no description was returned.";

    State.attachedImage = description;

    const input = $("#prompt");

    if (input && !input.value.trim()) {
      input.value = "Analyze this image.";
    }

    addMessage(
      "assistant",
      "Image analyzed. " + description +
      "\n\nYou can now ask me questions about it."
    );

    setStatus("Ready");

  } catch (error) {
    console.error("Image analysis failed:", error);
    alert("Image analysis failed: " + error.message);
    setStatus("Ready");

  } finally {
    if (imageURL) URL.revokeObjectURL(imageURL);
  }
}

/* ============================================================
   NOTEBOOK — SOURCE CONTEXT
============================================================ */

function updateNotebookContext() {
  State.notebookContext = State.notebookSources
    .map(source => `
SOURCE: ${source.name}
TYPE: ${source.type}
URL: ${source.url || "Local document"}
ADDED: ${source.addedAt ? new Date(source.addedAt).toLocaleString() : "Unknown"}
CONTENT:
${source.content || ""}
`)
    .join("\n\n")
    .slice(0, NOVA_CONFIG.maxNotebookCharacters);
}

function renderNotebookSources() {
  const container = $("#notebookSources");
  if (!container) return;

  if (!State.notebookSources.length) {
    container.innerHTML = '<p class="empty-state">No sources added yet.</p>';
    return;
  }

  container.innerHTML = State.notebookSources.map(source => `
    <div class="source-item">
      <strong>${escapeHTML(source.name)}</strong>
      <div>${escapeHTML(source.type)}</div>
      ${
        source.url
          ? `<a href="${escapeHTML(source.url)}" target="_blank" rel="noopener noreferrer">Open source</a>`
          : ""
      }
      ${
        source.description
          ? `<p>${escapeHTML(source.description)}</p>`
          : ""
      }
      ${
        source.extractedAt
          ? `<small>Extracted: ${new Date(source.extractedAt).toLocaleString()}</small>`
          : ""
      }
      <button data-source-delete="${source.id}">Remove</button>
    </div>
  `).join("");
}

/* ============================================================
   NOTEBOOK — PDF READER
============================================================ */

async function readPDF(file) {
  if (!window.pdfjsLib) {
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");

      script.src =
        "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";

      script.onload = resolve;
      script.onerror = reject;

      document.head.appendChild(script);
    });
  }

  window.pdfjsLib.GlobalWorkerOptions.workerSrc =
    "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

  const buffer = await file.arrayBuffer();

  const pdf = await window.pdfjsLib.getDocument({
    data: buffer
  }).promise;

  let text = "";

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();

    text += content.items.map(item => item.str).join(" ") + "\n";
  }

  return text;
}

/* ============================================================
   NOTEBOOK — FILE SOURCES
============================================================ */

async function addNotebookFiles(files) {
  for (const file of files) {
    try {
      let content = "";
      const extension = file.name.split(".").pop().toLowerCase();

      if (extension === "pdf") {
        content = await readPDF(file);
      } else if (["txt", "md", "markdown"].includes(extension)) {
        content = await file.text();
      } else {
        continue;
      }

      const source = {
        id: makeId(),
        name: file.name,
        type: extension.toUpperCase(),
        content: content.slice(0, NOVA_CONFIG.maxSourceCharacters),
        originalCharacters: content.length,
        truncated: content.length > NOVA_CONFIG.maxSourceCharacters,
        description: "",
        url: "",
        addedAt: Date.now()
      };

      State.notebookSources.push(source);

    } catch (error) {
      console.error("Could not read notebook file:", error);
      alert(`Could not read ${file.name}: ${error.message}`);
    }
  }

  saveNotebook();
  updateNotebookContext();
  renderNotebookSources();

  recordActivity("Notebook documents added");
}

/* ============================================================
   NOTEBOOK — REAL WEBPAGE EXTRACTION
============================================================ */

async function addNotebookWebSource() {
  const input = $("#notebookUrlInput");
  const button = $("#addWebSourceBtn");
  const url = input?.value.trim();

  if (!url) {
    alert("Enter a webpage address first.");
    return;
  }

  let parsed;

  try {
    parsed = new URL(url);

    if (parsed.protocol !== "https:") {
      throw new Error("Use a secure HTTPS webpage address.");
    }

  } catch (error) {
    alert(error.message || "Enter a valid webpage address.");
    return;
  }

  if (!State.session?.access_token) {
    alert("Sign in to NOVA before extracting webpage content.");
    return;
  }

  if (State.notebookSources.some(
    source => source.url === parsed.href
  )) {
    alert("This webpage is already in your notebook.");
    return;
  }

  if (button) {
    button.disabled = true;
    button.textContent = "Extracting...";
  }

  setStatus("Extracting webpage");

  try {
    const result = await backendRequest("/api/notebook/extract", {
      method: "POST",
      body: JSON.stringify({
        url: parsed.href
      })
    });

    if (!result.source || !result.source.content) {
      throw new Error("The webpage did not return readable content.");
    }

    const extracted = result.source;

    State.notebookSources.push({
      id: makeId(),
      name: extracted.title || parsed.hostname,
      type: "WEBPAGE",
      url: extracted.url || parsed.href,
      description: extracted.description || "",
      content: extracted.content.slice(
        0,
        NOVA_CONFIG.maxSourceCharacters
      ),
      originalCharacters: extracted.content.length,
      truncated: Boolean(extracted.truncated),
      extractedAt: extracted.extractedAt || Date.now(),
      addedAt: Date.now()
    });

    saveNotebook();
    updateNotebookContext();
    renderNotebookSources();

    input.value = "";

    recordActivity(
      "Webpage extracted",
      extracted.title || parsed.hostname
    );

    setStatus("Webpage added");

    alert("Webpage successfully extracted and added to your notebook.");

  } catch (error) {
    console.error("Web extraction failed:", error);

    setStatus("Extraction failed");

    alert(
      "NOVA couldn't extract this webpage.\n\n" +
      error.message +
      "\n\nSome websites block automated extraction."
    );

  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Add webpage";
    }
  }
}

/* ============================================================
   NOTEBOOK — SOURCE REMOVAL
============================================================ */

function deleteNotebookSource(id) {
  State.notebookSources = State.notebookSources.filter(
    source => source.id !== id
  );

  saveNotebook();
  updateNotebookContext();
  renderNotebookSources();

  recordActivity("Notebook source removed");
}

/* ============================================================
   NOTEBOOK — CHAT
============================================================ */

function renderNotebookChat() {
  const chat = $("#notebookChat");
  if (!chat) return;

  chat.innerHTML = "";

  State.notebookMessages.forEach(message => {
    const element = document.createElement("div");

    element.className =
      `message ${message.role === "user" ? "user-message" : "assistant-message"}`;

    element.innerHTML = `
      <div class="message-avatar">${message.role === "user" ? "U" : "N"}</div>
      <div class="message-content">
        <div class="message-name">
          ${message.role === "user" ? "YOU" : "NOVA NOTEBOOK"}
        </div>
        <div class="message-text">${formatMessage(message.content)}</div>
      </div>
    `;

    chat.appendChild(element);
  });

  chat.scrollTop = chat.scrollHeight;
}

function addNotebookMessage(role, content) {
  State.notebookMessages.push({
    role,
    content: String(content),
    timestamp: Date.now()
  });

  saveNotebookMessages();
  renderNotebookChat();
}

async function sendNotebookQuestion() {
  const input = $("#notebookPrompt");
  const question = input?.value.trim();

  if (!question) return;

  if (!State.notebookSources.length) {
    alert("Add at least one source first.");
    return;
  }

  input.value = "";

  addNotebookMessage("user", question);

  const sourceContext = State.notebookContext;

  const fullPrompt = `
You are NOVA Notebook, a research and study assistant.

Answer the user's question using the supplied sources.

Rules:
- Prioritize the supplied sources.
- Identify which source supports important claims.
- Never invent quotations or page numbers.
- If the answer is not in the supplied material, say so.
- Clearly distinguish source information from general explanation.
- Use headings when they improve clarity.

QUESTION:
${question}

NOTEBOOK SOURCES:
${sourceContext}
`;

  const chat = $("#notebookChat");

  const typing = document.createElement("div");
  typing.id = "notebookTyping";
  typing.className = "message assistant-message";
  typing.textContent = "NOVA Notebook is researching...";

  chat?.appendChild(typing);

  try {
    let answer;

    if (State.session?.access_token) {
      try {
        const result = await getOnlineResponse(fullPrompt, {
          messages: State.notebookMessages.slice(-14),
          notebookContext: sourceContext
        });

        answer = appendCitations(result);

      } catch (error) {
        console.warn("Notebook online request failed:", error);
        answer = await getOfflineResponse(fullPrompt);
      }

    } else {
      answer = await getOfflineResponse(fullPrompt);
    }

    $("#notebookTyping")?.remove();

    addNotebookMessage("assistant", answer);

    recordActivity("Notebook question", question.slice(0, 60));

  } catch (error) {
    $("#notebookTyping")?.remove();

    addNotebookMessage(
      "assistant",
      "I couldn't answer that question: " + error.message
    );
  }
}

/* ============================================================
   NOTEBOOK — STUDY STUDIO
============================================================ */

async function generateStudyMaterial(type) {
  if (!State.notebookSources.length) {
    alert("Add sources before generating study material.");
    return;
  }

  const output = $("#studioOutput");
  if (!output) return;

  output.textContent = "Generating " + type + "...";

  const prompts = {
    summary: "Create a clear, detailed summary of these sources.",
    flashcards: "Create useful question-and-answer flashcards from these sources.",
    quiz: "Create a practice quiz with questions and answers based on these sources.",
    guide: "Create a structured study guide with key concepts, definitions and explanations."
  };

  const prompt = `
${prompts[type]}

Use only the supplied notebook content.
Organize the response with headings and clear explanations.
Identify the source when possible.

${State.notebookContext}
`;

  try {
    let result;

    if (State.session?.access_token) {
      try {
        const online = await getOnlineResponse(prompt, {
          notebookContext: State.notebookContext
        });

        result = appendCitations(online);

      } catch {
        result = await getOfflineResponse(prompt);
      }

    } else {
      result = await getOfflineResponse(prompt);
    }

    output.innerHTML = formatMessage(result);

    recordActivity("Study material generated", type);

  } catch (error) {
    output.textContent = "Generation failed: " + error.message;
  }
}

/* ============================================================
   NOTIFICATIONS — STORAGE AND RENDERING
============================================================ */

function createNotification(title, message, options = {}) {
  const notification = {
    id: makeId(),
    title,
    message,
    type: options.type || "general",
    createdAt: Date.now(),
    read: false,
    target: options.target || ""
  };

  State.notifications.unshift(notification);
  saveNotifications();

  renderNotifications();
  updateNotificationBadge();

  return notification;
}

function updateNotificationBadge() {
  const unread = State.notifications.filter(
    item => !item.read
  ).length;

  const buttons = [
    $("#notificationNavBtn"),
    $("#notificationBtn")
  ];

  buttons.forEach(button => {
    if (!button) return;

    let badge = button.querySelector(".notification-count");

    if (unread > 0) {
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "notification-count";
        button.appendChild(badge);
      }

      badge.textContent = unread > 99 ? "99+" : String(unread);

    } else {
      badge?.remove();
    }
  });
}

function renderNotifications() {
  const container = $("#notificationList");
  if (!container) return;

  if (!State.notifications.length) {
    container.innerHTML = `
      <p class="empty-state">No notifications yet.</p>
    `;
    updateNotificationBadge();
    return;
  }

  container.innerHTML = State.notifications.map(item => `
    <div class="notification-item ${item.read ? "read" : "unread"}">
      <strong>${escapeHTML(item.title)}</strong>
      <p>${escapeHTML(item.message)}</p>
      <small>${new Date(item.createdAt).toLocaleString()}</small>
      <div class="nova-panel-actions">
        ${
          item.read
            ? ""
            : `<button data-notification-read="${item.id}">Mark read</button>`
        }
        <button data-notification-delete="${item.id}">Delete</button>
      </div>
    </div>
  `).join("");

  updateNotificationBadge();
}

function markNotificationRead(id) {
  const item = State.notifications.find(
    notification => notification.id === id
  );

  if (!item) return;

  item.read = true;
  saveNotifications();
  renderNotifications();
}

function deleteNotification(id) {
  State.notifications = State.notifications.filter(
    item => item.id !== id
  );

  saveNotifications();
  renderNotifications();
}

function markAllNotificationsRead() {
  State.notifications.forEach(item => {
    item.read = true;
  });

  saveNotifications();
  renderNotifications();
}

function clearNotifications() {
  if (!confirm("Clear all NOVA notifications?")) return;

  State.notifications = [];
  saveNotifications();
  renderNotifications();
}

/* ============================================================
   NOTIFICATIONS — BROWSER PERMISSION
============================================================ */

function updateNotificationPermissionStatus() {
  const element = $("#notificationPermissionStatus");
  if (!element) return;

  if (!("Notification" in window)) {
    element.textContent = "Browser notifications are not supported.";
    return;
  }

  const permission = Notification.permission;

  const labels = {
    granted: "Browser notifications enabled.",
    denied: "Browser notifications blocked in browser settings.",
    default: "Browser notification permission has not been requested."
  };

  element.textContent = labels[permission] || permission;
}

async function enableNotifications() {
  if (!("Notification" in window)) {
    alert("This browser does not support notifications.");
    return;
  }

  try {
    const permission = await Notification.requestPermission();

    updateNotificationPermissionStatus();

    if (permission === "granted") {
      createNotification(
        "Notifications enabled",
        "NOVA can now display browser notifications while the app is active.",
        { type: "system" }
      );

      showBrowserNotification(
        "NOVA notifications enabled",
        "Your browser notification permission is active."
      );

    } else {
      alert("Notification permission was not granted.");
    }

  } catch (error) {
    console.error("Notification permission error:", error);
    alert("Could not enable notifications.");
  }
}

async function showBrowserNotification(title, message) {
  if (!("Notification" in window)) return;
  if (Notification.permission !== "granted") return;

  try {
    if ("serviceWorker" in navigator) {
      const registration = await navigator.serviceWorker.getRegistration();

      if (registration?.showNotification) {
        await registration.showNotification(title, {
          body: message,
          icon: "./icon.png",
          badge: "./icon.png",
          tag: "nova-" + Date.now()
        });

        return;
      }
    }

    new Notification(title, {
      body: message
    });

  } catch (error) {
    console.warn("Browser notification could not be displayed:", error);
  }
}

function showNotificationWorkspace() {
  switchWorkspace("notifications");
  updateNotificationPermissionStatus();
  renderNotifications();
}

/* ============================================================
   NOTIFICATIONS — TASK REMINDERS
============================================================ */

function scheduleTaskReminder(task) {
  if (!task || !task.reminderAt || task.completed) return;

  const reminderTime = Number(task.reminderAt);
  if (!Number.isFinite(reminderTime)) return;

  const existing = State.reminderTimers.get(task.id);

  if (existing) {
    clearTimeout(existing);
    State.reminderTimers.delete(task.id);
  }

  const delay = reminderTime - Date.now();

  if (delay <= 0) {
    if (!task.reminderSent) {
      sendTaskReminder(task);
    }
    return;
  }

  // Browser timers have a maximum reliable delay.
  const timer = setTimeout(() => {
    sendTaskReminder(task);
  }, Math.min(delay, 2147480000));

  State.reminderTimers.set(task.id, timer);
}

function sendTaskReminder(task) {
  if (!task || task.completed || task.reminderSent) return;

  task.reminderSent = true;
  writeStorage(STORAGE.tasks, State.tasks);

  createNotification(
    "Task reminder",
    `Reminder: ${task.name}`,
    { type: "task" }
  );

  showBrowserNotification(
    "NOVA task reminder",
    task.name
  );

  recordActivity("Task reminder", task.name);
}

function restoreTaskReminders() {
  State.tasks.forEach(task => {
    if (task.reminderAt && !task.completed && !task.reminderSent) {
      scheduleTaskReminder(task);
    }
  });
}

/* ============================================================
   PROJECTS AND TASKS
============================================================ */

function createProject(name, description = "") {
  const project = {
    id: makeId(),
    name,
    description,
    createdAt: Date.now()
  };

  State.projects.push(project);
  writeStorage(STORAGE.projects, State.projects);

  recordActivity("Project created", name);

  return project;
}

function createTask(name, projectId = null, reminderAt = null) {
  const task = {
    id: makeId(),
    name,
    projectId,
    completed: false,
    createdAt: Date.now(),
    reminderAt: reminderAt ? Number(reminderAt) : null,
    reminderSent: false
  };

  State.tasks.push(task);
  writeStorage(STORAGE.tasks, State.tasks);

  if (task.reminderAt) {
    scheduleTaskReminder(task);
  }

  recordActivity("Task created", name);

  return task;
}

function completeTask(id) {
  const task = State.tasks.find(item => item.id === id);
  if (!task) return;

  task.completed = true;

  const timer = State.reminderTimers.get(id);

  if (timer) {
    clearTimeout(timer);
    State.reminderTimers.delete(id);
  }

  writeStorage(STORAGE.tasks, State.tasks);

  recordActivity("Task completed", task.name);
}

/* ============================================================
   APPROVALS
============================================================ */

function requestApproval(action, details = "") {
  const approval = {
    id: makeId(),
    action,
    details,
    status: "pending",
    createdAt: Date.now()
  };

  State.approvals.unshift(approval);
  writeStorage(STORAGE.approvals, State.approvals);

  return approval;
}

function resolveApproval(id, approved) {
  const item = State.approvals.find(entry => entry.id === id);
  if (!item) return;

  item.status = approved ? "approved" : "rejected";
  item.resolvedAt = Date.now();

  writeStorage(STORAGE.approvals, State.approvals);

  recordActivity(
    approved ? "Approval granted" : "Approval rejected",
    item.action
  );
}

/* ============================================================
   EVENT HANDLERS
============================================================ */

function setupEvents() {
  $("#newChat")?.addEventListener("click", () => {
    createConversation();
    switchWorkspace("chat");
  });

  $("#chatNavBtn")?.addEventListener("click", () => {
    switchWorkspace("chat");
  });

  $("#notebookNavBtn")?.addEventListener("click", () => {
    switchWorkspace("notebook");
    renderNotebookSources();
    renderNotebookChat();
  });

  $("#notificationNavBtn")?.addEventListener(
    "click",
    showNotificationWorkspace
  );

  $("#notificationBtn")?.addEventListener(
    "click",
    showNotificationWorkspace
  );

  $("#enableNotificationsBtn")?.addEventListener(
    "click",
    enableNotifications
  );

  $("#notificationBackBtn")?.addEventListener("click", () => {
    switchWorkspace("chat");
  });

  $("#memoryNavBtn")?.addEventListener("click", showMemoryPanel);

  $("#imageNavBtn")?.addEventListener("click", () => {
    $("#imageInput")?.click();
  });

  $("#labNavBtn")?.addEventListener("click", showHolographicLab);

  $("#viewerNavBtn")?.addEventListener("click", () => {
    open3DViewer();
  });

  $("#historyNavBtn")?.addEventListener("click", showHistoryPanel);

  $("#accountNavBtn")?.addEventListener("click", showAccountPanel);

  $("#backToChatBtn")?.addEventListener("click", () => {
    switchWorkspace("chat");
  });

  $("#sendBtn")?.addEventListener("click", sendMessage);

  $("#prompt")?.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
  });

  $("#prompt")?.addEventListener("input", event => {
    event.target.style.height = "auto";
    event.target.style.height =
      Math.min(event.target.scrollHeight, 130) + "px";
  });

  $("#voiceBtn")?.addEventListener("click", startVoiceInput);

  $("#voiceSettingsBtn")?.addEventListener("click", toggleAutoSpeak);

  $("#imageBtn")?.addEventListener("click", () => {
    $("#imageInput")?.click();
  });

  $("#imageInput")?.addEventListener("change", event => {
    const file = event.target.files?.[0];
    if (file) analyzeImage(file);
    event.target.value = "";
  });

  $("#notebookFileInput")?.addEventListener("change", event => {
    addNotebookFiles(Array.from(event.target.files || []));
    event.target.value = "";
  });

  $("#addWebSourceBtn")?.addEventListener(
    "click",
    addNotebookWebSource
  );

  $("#notebookSendBtn")?.addEventListener(
    "click",
    sendNotebookQuestion
  );

  $("#notebookPrompt")?.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      sendNotebookQuestion();
    }
  });

  $("#summaryBtn")?.addEventListener("click", () => {
    generateStudyMaterial("summary");
  });

  $("#flashcardsBtn")?.addEventListener("click", () => {
    generateStudyMaterial("flashcards");
  });

  $("#quizBtn")?.addEventListener("click", () => {
    generateStudyMaterial("quiz");
  });

  $("#studyGuideBtn")?.addEventListener("click", () => {
    generateStudyMaterial("guide");
  });

  $("#markAllNotificationsReadBtn")?.addEventListener(
    "click",
    markAllNotificationsRead
  );

  $("#clearNotificationsBtn")?.addEventListener(
    "click",
    clearNotifications
  );

  // Panel and notification event delegation.
  document.addEventListener("click", async event => {
    const target = event.target;

    if (target.id === "saveMemoryBtn") {
      const input = $("#memoryInput");

      if (input?.value.trim()) {
        remember(input.value);
        showMemoryPanel();
      }
    }

    if (target.id === "historyNewChatBtn") {
      closePanel();
      createConversation();
      switchWorkspace("chat");
    }

    if (target.dataset.memoryDelete) {
      State.memory = State.memory.filter(
        item => item.id !== target.dataset.memoryDelete
      );

      saveMemory();
      showMemoryPanel();
    }

    if (target.dataset.memoryPin) {
      const item = State.memory.find(
        memory => memory.id === target.dataset.memoryPin
      );

      if (item) item.pinned = !item.pinned;

      saveMemory();
      showMemoryPanel();
    }

    if (target.dataset.conversationOpen) {
      openConversation(target.dataset.conversationOpen);
    }

    if (target.dataset.conversationDelete) {
      deleteConversation(target.dataset.conversationDelete);
    }

    if (target.dataset.sourceDelete) {
      deleteNotebookSource(target.dataset.sourceDelete);
    }

    if (target.dataset.notificationRead) {
      markNotificationRead(target.dataset.notificationRead);
    }

    if (target.dataset.notificationDelete) {
      deleteNotification(target.dataset.notificationDelete);
    }

    if (target.id === "signInBtn") {
      try {
        await signIn(
          $("#accountEmail").value.trim(),
          $("#accountPassword").value
        );

        showAccountPanel();

      } catch (error) {
        alert(error.message);
      }
    }

    if (target.id === "signUpBtn") {
      try {
        await signUp(
          $("#accountEmail").value.trim(),
          $("#accountPassword").value
        );

        alert(
          "Account registration submitted. Check your email if confirmation is required."
        );

      } catch (error) {
        alert(error.message);
      }
    }

    if (target.id === "signOutBtn") {
      try {
        await signOut();
        showAccountPanel();

      } catch (error) {
        alert(error.message);
      }
    }

    if (target.id === "refreshModelsBtn") {
      try {
        await loadModels();
      } catch (error) {
        alert(error.message);
      }
    }

    if (target.id === "uploadModelBtn") {
      try {
        await uploadModel();
      } catch (error) {
        alert(error.message);
      }
    }

    if (target.dataset.modelOpen) {
      try {
        await openStoredModel(target.dataset.modelOpen);
      } catch (error) {
        alert(error.message);
      }
    }

    if (target.dataset.modelDelete) {
      try {
        await deleteStoredModel(target.dataset.modelDelete);
      } catch (error) {
        alert(error.message);
      }
    }

    if (target.id === "load3DModelBtn") {
      display3DModel($("#modelUrlInput")?.value.trim());
    }

    if (target.id === "generateLabBtn") {
      generateLabContent();
    }
  });
}

/* ============================================================
   STARTUP
============================================================ */

async function startNOVA() {
  loadState();

  renderChat();
  renderNotebookSources();
  renderNotebookChat();
  updateNotebookContext();

  renderNotifications();
  updateNotificationPermissionStatus();
  restoreTaskReminders();

  setupEvents();

  setStatus("Initializing");

  await initializeSupabase();

  if (State.session?.access_token) {
    setStatus("Online account connected");
  } else {
    setStatus("Initializing offline AI");
    initializeLocalAI();
  }

  console.log("NOVA V23 initialized.");
}

/* ============================================================
   PUBLIC API
============================================================ */

window.NOVA_API = {
  sendMessage,
  remember,
  forgetMemory,
  searchMemory,

  createProject,
  createTask,
  completeTask,

  requestApproval,
  resolveApproval,

  open3DViewer,
  switchWorkspace,
  speak,

  createNotification,
  markNotificationRead,
  markAllNotificationsRead,

  enableNotifications,
  scheduleTaskReminder,

  addNotebookWebSource,
  addNotebookFiles,
  sendNotebookQuestion,

  getState: () => State
};

window.NOVA_V23 = {
  version: NOVA_CONFIG.version,
  state: State,
  config: NOVA_CONFIG,
  api: window.NOVA_API
};

// Backward compatibility.
window.NOVA_V22 = window.NOVA_V23;
window.NOVA_V19 = window.NOVA_V23;
window.NOVA_V18 = window.NOVA_V23;
window.NOVA_V17 = window.NOVA_V23;

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", startNOVA);
} else {
  startNOVA();
}
