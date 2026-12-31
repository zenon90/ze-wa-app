let socket = null;
let activeJid = null;
let allChats = [];

const sidebar = document.getElementById('sidebar');
const menuToggle = document.getElementById('menuToggle');
const closeSidebar = document.getElementById('closeSidebar');
const serverUrlInput = document.getElementById('serverUrlInput');
const saveServerBtn = document.getElementById('saveServerBtn');
const phoneInput = document.getElementById('phoneInput');
const getCodeBtn = document.getElementById('getCodeBtn');
const pairingCodeDisplay = document.getElementById('pairingCodeDisplay');
const connStatus = document.getElementById('connStatus');

const chatsList = document.getElementById('chatsList');
const searchInput = document.getElementById('searchInput');
const newChatBtn = document.getElementById('newChatBtn');
const newChatBox = document.getElementById('newChatBox');
const newRecipientInput = document.getElementById('newRecipientInput');
const startChatBtn = document.getElementById('startChatBtn');

const appContainer = document.querySelector('.app-container');
const backToChats = document.getElementById('backToChats');
const activeChatAvatar = document.getElementById('activeChatAvatar');
const activeChatName = document.getElementById('activeChatName');
const activeChatJid = document.getElementById('activeChatJid');
const messagesArea = document.getElementById('messagesArea');

const toggleBtnBuilder = document.getElementById('toggleBtnBuilder');
const buttonBuilder = document.getElementById('buttonBuilder');
const btnTextInput = document.getElementById('btnTextInput');
const btnUrlInput = document.getElementById('btnUrlInput');

const messageInput = document.getElementById('messageInput');
const sendBtn = document.getElementById('sendBtn');

if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
}

menuToggle.onclick = () => sidebar.classList.add('open');
closeSidebar.onclick = () => sidebar.classList.remove('open');

newChatBtn.onclick = () => {
    newChatBox.style.display = newChatBox.style.display === 'none' ? 'flex' : 'none';
};

toggleBtnBuilder.onclick = () => {
    buttonBuilder.style.display = buttonBuilder.style.display === 'none' ? 'block' : 'none';
};

backToChats.onclick = () => {
    appContainer.classList.remove('chat-active');
};

searchInput.oninput = () => renderChatsList();

const savedUrl = localStorage.getItem('zenon_wa_server');
if (savedUrl) {
    serverUrlInput.value = savedUrl;
    initSocket(savedUrl);
}

saveServerBtn.onclick = () => {
    const url = serverUrlInput.value.trim();
    if (!url) return alert('يرجى إدخال رابط السيرفر أولاً');
    localStorage.setItem('zenon_wa_server', url);
    initSocket(url);
    sidebar.classList.remove('open');
};

function initSocket(url) {
    if (socket) socket.disconnect();
    socket = io(url);

    socket.on('status', (status) => {
        if (status === 'connected') {
            connStatus.textContent = 'متصل بواتساب';
            connStatus.classList.add('online');
        } else {
            connStatus.textContent = 'غير متصل';
            connStatus.classList.remove('online');
        }
    });

    socket.on('pairing-code', (code) => {
        pairingCodeDisplay.style.display = 'block';
        pairingCodeDisplay.textContent = code;
    });

    socket.on('chats-sync', (chats) => {
        allChats = chats;
        renderChatsList();
        if (activeJid) renderMessages(activeJid);
    });

    socket.on('new-message', (msg) => {
        if (msg.jid === activeJid) {
            appendMessage(msg);
        }
    });

    socket.on('error', (err) => alert(err));
}

getCodeBtn.onclick = () => {
    if (!socket) return alert('اتصل بالسيرفر أولاً من القائمة الجانبية');
    const phone = phoneInput.value.trim();
    if (!phone) return alert('أدخل رقم الهاتف مع رمز الدولة');
    socket.emit('request-pairing', phone);
};

startChatBtn.onclick = () => {
    const num = newRecipientInput.value.replace(/[^0-9]/g, '');
    if (!num) return;
    const jid = `${num}@s.whatsapp.net`;
    if (!allChats.find(c => c.jid === jid)) {
        allChats.unshift({ jid, name: num, lastMessage: 'محادثة جديدة', time: '', messages: [] });
    }
    openChat(jid, num);
    newChatBox.style.display = 'none';
    newRecipientInput.value = '';
};

function renderChatsList() {
    const query = searchInput.value.trim().toLowerCase();
    const filtered = allChats.filter(c =>
        (c.name || '').toLowerCase().includes(query) ||
        (c.jid || '').includes(query)
    );
    if (filtered.length === 0) return;
    chatsList.innerHTML = '';
    filtered.forEach(chat => {
        const div = document.createElement('div');
        div.className = `chat-item ${chat.jid === activeJid ? 'active' : ''}`;
        div.innerHTML = `
            <div class="chat-avatar">${(chat.name || 'U')[0].toUpperCase()}</div>
            <div class="chat-meta">
                <div class="chat-meta-top">
                    <span class="chat-name">${chat.name}</span>
                    <span class="chat-time">${chat.time || ''}</span>
                </div>
                <div class="chat-preview">${chat.lastMessage || ''}</div>
            </div>
        `;
        div.onclick = () => openChat(chat.jid, chat.name);
        chatsList.appendChild(div);
    });
}

function openChat(jid, name) {
    activeJid = jid;
    activeChatAvatar.textContent = (name || 'Z')[0].toUpperCase();
    activeChatName.textContent = name;
    activeChatJid.textContent = jid.split('@')[0];
    appContainer.classList.add('chat-active');
    renderChatsList();
    renderMessages(jid);
}

function renderMessages(jid) {
    const chat = allChats.find(c => c.jid === jid);
    messagesArea.innerHTML = '';
    if (!chat || !chat.messages || chat.messages.length === 0) {
        messagesArea.innerHTML = '<div class="empty-state">ابدأ المراسلة الآن...</div>';
        return;
    }
    chat.messages.forEach(msg => appendMessage(msg));
}

function appendMessage(msg) {
    const div = document.createElement('div');
    div.className = `msg-bubble ${msg.fromMe ? 'msg-out' : 'msg-in'}`;
    div.innerHTML = `
        <div>${msg.text}</div>
        <span class="msg-time">${msg.timestamp}</span>
    `;
    messagesArea.appendChild(div);
    messagesArea.scrollTop = messagesArea.scrollHeight;
}

function sendMessage() {
    if (!socket) return alert('يرجى ربط السيرفر من القائمة الجانبية أولاً');
    if (!activeJid) return alert('اختر محادثة أو ابدأ محادثة جديدة أولاً');

    const text = messageInput.value.trim();
    const buttonText = btnTextInput.value.trim();
    const buttonUrl = btnUrlInput.value.trim();

    if (!text) return;

    socket.emit('send-message', {
        to: activeJid,
        text: text,
        buttonText: buttonText || null,
        buttonUrl: buttonUrl || null
    });

    messageInput.value = '';
    btnTextInput.value = '';
    btnUrlInput.value = '';
    buttonBuilder.style.display = 'none';
}

sendBtn.onclick = sendMessage;
messageInput.onkeypress = (e) => {
    if (e.key === 'Enter') sendMessage();
};
