
/* ============================================================
   NOVA V22 — INTEGRATED AI WORKSTATION

   FEATURES
   1. Online AI + Offline WebLLM
   2. Persistent conversations
   3. Memory 2.0
   4. Voice input and automatic voice responses
   5. NOVA Notebook — PDF, TXT, Markdown and web references
   6. Image understanding
   7. Holographic Lab
   8. 3D Model Viewer
   9. Supabase authentication
   10. Private 3D model library
   11. Projects, tasks and activity storage
   12. V22 icon navigation

============================================================ */

const NOVA_CONFIG = {
  version: "22.0",

  supabaseUrl: "https://rawnqjfpeuyncssppumk.supabase.co",

  // Browser-safe Supabase publishable key.
  supabaseKey: "sb_publishable_oOlwe8T3nIqeXkhAo1IWuw_T7aEKMWQ",

  backendUrl: "https://nova-3d-backbend.onrender.com",

  model: "Qwen2.5-0.5B-Instruct-q4f16_1-MLC",
  fallbackModel: "SmolLM2-360M-Instruct-q4f16_1-MLC",

  storagePrefix: "nova_v22_",

  autoSpeak: true,
  maxHistory: 100,
  maxMemory: 100,
  maxNotebookCharacters: 45000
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
  notebook: NOVA_CONFIG.storagePrefix + "notebook"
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

  autoSpeak: NOVA_CONFIG.autoSpeak,
  isSending: false,
  isListening: false,
  attachedImage: null,
  imagePipeline: null,

  activeWorkspace: "chat"
};

/* ============================================================
   STORAGE
============================================================ */

function readStorage(key, fallback = []) {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch {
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
  State.activeConversationId = readStorage(STORAGE.activeConversation, null);

  State.memory = readStorage(STORAGE.memory, []);
  State.projects = readStorage(STORAGE.projects, []);
  State.tasks = readStorage(STORAGE.tasks, []);
  State.activity = readStorage(STORAGE.activity, []);
  State.approvals = readStorage(STORAGE.approvals, []);

  State.notebookSources = readStorage(STORAGE.notebook, []);

  State.autoSpeak = readStorage(
    STORAGE.autoSpeak,
    NOVA_CONFIG.autoSpeak
  );

  if (!Array.isArray(State.messages)) State.messages = [];
  if (!Array.isArray(State.conversations)) State.conversations = [];
  if (!Array.isArray(State.memory)) State.memory = [];
  if (!Array.isArray(State.notebookSources)) State.notebookSources = [];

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

    if (State.messages.length) {
      const firstUserMessage = State.messages.find(
        message => message.role === "user"
      );

      if (firstUserMessage) {
        conversation.title = firstUserMessage.content.slice(0, 42);
      }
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

/* ============================================================
   ACTIVITY
============================================================ */

function recordActivity(action, details = "") {
  State.activity.unshift({
    id: crypto.randomUUID(),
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
    id: crypto.randomUUID(),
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

  text = text.replace(
    /```([\s\S]*?)```/g,
    (_, code) => `<pre><code>${code}</code></pre>`
  );

  text = text.replace(
    /\*\*(.*?)\*\*/g,
    "<strong>$1</strong>"
  );

  text = text.replace(
    /\n/g,
    "<br>"
  );

  return text;
}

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

  if (scroll) {
    chat.scrollTop = chat.scrollHeight;
  }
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

function setStatus(text) {
  const status = $("#engineStatus");
  const coreStatus = $("#coreStatusText");

  if (status) status.textContent = text.toUpperCase();
  if (coreStatus) coreStatus.textContent = text.toUpperCase();
}

function showTyping() {
  const chat = $("#chat");
  if (!chat) return;

  const old = $("#novaTyping");
  if (old) old.remove();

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
    id: crypto.randomUUID(),
    text: text.trim(),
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
  if (!State.memory.length) return "";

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

/* ============================================================
   MEMORY PANEL
============================================================ */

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

  if (chatWorkspace) {
    chatWorkspace.hidden = workspace !== "chat";
  }

  if (notebookWorkspace) {
    notebookWorkspace.hidden = workspace !== "notebook";
  }

  document.querySelectorAll(".side-icon").forEach(button => {
    button.classList.remove("active");
  });

  const activeButtons = {
    chat: "#chatNavBtn",
    notebook: "#notebookNavBtn"
  };

  if (activeButtons[workspace]) {
    $(activeButtons[workspace])?.classList.add("active");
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
    throw new Error(data.error || data.message || `Request failed (${response.status})`);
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
      "Offline AI could not load. Check your browser's WebGPU support or sign in for online AI."
    );
  }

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
      ...history,
      { role: "user", content: prompt }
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

async function getOnlineResponse(prompt) {
  if (!State.session?.access_token) {
    throw new Error("No signed-in account.");
  }

  const result = await backendRequest("/api/chat", {
    method: "POST",
    body: JSON.stringify({
      message: prompt,
      messages: State.messages.slice(-14),
      memoryContext: getMemoryContext(),
      notebookContext: State.notebookContext,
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
        response = result.text;
        online = true;

        if (result.searchedWeb) {
          response += "\n\nWEB SEARCH USED";
        }

        if (result.citations.length) {
          response += "\n\nSources:\n" +
            result.citations.map(citation => {
              if (typeof citation === "string") return citation;
              return citation.title
                ? `${citation.title}: ${citation.url || ""}`
                : citation.url || "";
            }).join("\n");
        }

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

    const message =
      "I couldn't complete that request. " + error.message;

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

    const imageURL = URL.createObjectURL(file);

    const result = await State.imagePipeline(imageURL);

    URL.revokeObjectURL(imageURL);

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
  }
}

/* ============================================================
   NOTEBOOK — SOURCE MANAGEMENT
============================================================ */

function updateNotebookContext() {
  State.notebookContext = State.notebookSources
    .map(source => {
      return `
SOURCE: ${source.name}
TYPE: ${source.type}
CONTENT:
${source.content || source.url || ""}
`;
    })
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
      <button data-source-delete="${source.id}">Remove</button>
    </div>
  `).join("");
}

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
  const pdf = await window.pdfjsLib.getDocument({ data: buffer }).promise;

  let text = "";

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();

    text += content.items.map(item => item.str).join(" ") + "\n";
  }

  return text;
}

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

      State.notebookSources.push({
        id: crypto.randomUUID(),
        name: file.name,
        type: extension.toUpperCase(),
        content: content.slice(0, 30000),
        addedAt: Date.now()
      });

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

function addNotebookWebSource() {
  const input = $("#notebookUrlInput");
  const url = input?.value.trim();

  if (!url) return;

  try {
    const parsed = new URL(url);

    if (!["https:", "http:"].includes(parsed.protocol)) {
      throw new Error("Unsupported URL");
    }

    State.notebookSources.push({
      id: crypto.randomUUID(),
      name: parsed.hostname,
      type: "WEB REFERENCE",
      url: parsed.href,
      content: `Web reference: ${parsed.href}`,
      addedAt: Date.now()
    });

    saveNotebook();
    updateNotebookContext();
    renderNotebookSources();

    input.value = "";

    recordActivity("Notebook web reference added", parsed.href);

  } catch {
    alert("Enter a valid web address.");
  }
}

/* ============================================================
   NOTEBOOK CHAT
============================================================ */

function addNotebookMessage(role, content) {
  State.notebookMessages.push({ role, content });

  const chat = $("#notebookChat");
  if (!chat) return;

  const message = document.createElement("div");
  message.className = `message ${role === "user" ? "user-message" : "assistant-message"}`;

  message.innerHTML = `
    <div class="message-avatar">${role === "user" ? "U" : "N"}</div>
    <div class="message-content">
      <div class="message-name">${role === "user" ? "YOU" : "NOVA NOTEBOOK"}</div>
      <div class="message-text">${formatMessage(content)}</div>
    </div>
  `;

  chat.appendChild(message);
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

  const fullPrompt = `
Answer the following question using the notebook sources.

If the answer is not contained in the supplied material, say so.
Do not invent quotations, page numbers or citations.

${question}

NOTEBOOK SOURCES:
${State.notebookContext}
`;

  try {
    let answer;

    if (State.session?.access_token) {
      try {
        const result = await getOnlineResponse(fullPrompt);
        answer = result.text;
      } catch {
        answer = await getOfflineResponse(fullPrompt);
      }
    } else {
      answer = await getOfflineResponse(fullPrompt);
    }

    addNotebookMessage("assistant", answer);

  } catch (error) {
    addNotebookMessage(
      "assistant",
      "I couldn't answer that question: " + error.message
    );
  }
}

/* ============================================================
   NOTEBOOK STUDY STUDIO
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

${State.notebookContext}
`;

  try {
    let result;

    if (State.session?.access_token) {
      try {
        const online = await getOnlineResponse(prompt);
        result = online.text;
      } catch {
        result = await getOfflineResponse(prompt);
      }
    } else {
      result = await getOfflineResponse(prompt);
    }

    output.innerHTML = formatMessage(result);

  } catch (error) {
    output.textContent = "Generation failed: " + error.message;
  }
}

/* ============================================================
   PROJECTS AND TASKS
============================================================ */

function createProject(name, description = "") {
  const project = {
    id: crypto.randomUUID(),
    name,
    description,
    createdAt: Date.now()
  };

  State.projects.push(project);
  writeStorage(STORAGE.projects, State.projects);

  recordActivity("Project created", name);

  return project;
}

function createTask(name, projectId = null) {
  const task = {
    id: crypto.randomUUID(),
    name,
    projectId,
    completed: false,
    createdAt: Date.now()
  };

  State.tasks.push(task);
  writeStorage(STORAGE.tasks, State.tasks);

  recordActivity("Task created", name);

  return task;
}

function completeTask(id) {
  const task = State.tasks.find(item => item.id === id);
  if (!task) return;

  task.completed = true;
  writeStorage(STORAGE.tasks, State.tasks);

  recordActivity("Task completed", task.name);
}

/* ============================================================
   APPROVALS
============================================================ */

function requestApproval(action, details = "") {
  const approval = {
    id: crypto.randomUUID(),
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

  $("#addWebSourceBtn")?.addEventListener("click", addNotebookWebSource);

  $("#notebookSendBtn")?.addEventListener("click", sendNotebookQuestion);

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

  // Panel event delegation.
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
        alert("Account registration submitted. Check your email if confirmation is required.");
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

    if (target.dataset.sourceDelete) {
      State.notebookSources = State.notebookSources.filter(
        source => source.id !== target.dataset.sourceDelete
      );

      saveNotebook();
      updateNotebookContext();
      renderNotebookSources();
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
  updateNotebookContext();

  setupEvents();

  setStatus("Initializing");

  await initializeSupabase();

  if (State.session?.access_token) {
    setStatus("Online account connected");
  } else {
    setStatus("Initializing offline AI");
    initializeLocalAI();
  }

  console.log("NOVA V22 initialized.");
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
  getState: () => State
};

window.NOVA_V22 = {
  version: NOVA_CONFIG.version,
  state: State,
  config: NOVA_CONFIG,
  api: window.NOVA_API
};

// Backward compatibility.
window.NOVA_V19 = window.NOVA_V22;
window.NOVA_V18 = window.NOVA_V22;
window.NOVA_V17 = window.NOVA_V22;

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", startNOVA);
} else {
  startNOVA();
}


