let socket = null;
let allChats = [];
let activeJid = null;
let currentFilter = 'all';

const pageTitle = document.getElementById('pageTitle');
const connDot = document.getElementById('connDot');
const chatsList = document.getElementById('chatsList');
const searchInput = document.getElementById('searchInput');
const messagesContainer = document.getElementById('messagesContainer');

// تطبيق الخلفية المحفوظة للمحادثات
const savedWallpaper = localStorage.getItem('zenon_wa_wallpaper');
if (savedWallpaper) {
    messagesContainer.style.backgroundImage = `linear-gradient(rgba(11,8,18,0.65), rgba(11,8,18,0.65)), url(${savedWallpaper})`;
}

// التنقل بين التبويبات السفلية (Chats, Calls, Updates, Tools)
document.querySelectorAll('.nav-item').forEach(btn => {
    btn.onclick = () => {
        document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.tab-view').forEach(t => t.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById(btn.dataset.tab).classList.add('active');
        pageTitle.textContent = btn.dataset.title;
    };
});

// فلاتر الدردشات
document.querySelectorAll('.pill').forEach(pill => {
    pill.onclick = () => {
        document.querySelectorAll('.pill').forEach(p => p.classList.remove('active'));
        pill.classList.add('active');
        currentFilter = pill.dataset.filter;
        renderChats();
    };
});

searchInput.oninput = () => renderChats();

// تغيير خلفية المحادثات من معرض الهاتف
const wallpaperFileInput = document.getElementById('wallpaperFileInput');
function triggerWallpaperPicker() {
    wallpaperFileInput.click();
}
document.getElementById('openWallpaperBtn').onclick = triggerWallpaperPicker;
document.getElementById('toolWallpaper').onclick = triggerWallpaperPicker;

wallpaperFileInput.onchange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
        localStorage.setItem('zenon_wa_wallpaper', reader.result);
        messagesContainer.style.backgroundImage = `linear-gradient(rgba(11,8,18,0.65), rgba(11,8,18,0.65)), url(${reader.result})`;
        alert('تم تعيين خلفية المحادثات بنجاح');
    };
    reader.readAsDataURL(file);
};

// أدوات الأعمال السريعة
document.getElementById('toolQuickBtnMsg').onclick = () => {
    document.getElementById('newChatModal').classList.add('open');
    document.getElementById('extraComposer').style.display = 'block';
};
document.getElementById('toolEphemeralMsg').onclick = () => {
    document.getElementById('newChatModal').classList.add('open');
    document.getElementById('extraComposer').style.display = 'block';
    document.getElementById('ephemeralSelect').value = '60';
};

// النوافذ المنبثقة
const settingsModal = document.getElementById('settingsModal');
document.getElementById('openSettingsBtn').onclick = () => settingsModal.classList.add('open');
document.getElementById('closeSettingsBtn').onclick = () => settingsModal.classList.remove('open');

const newChatModal = document.getElementById('newChatModal');
document.getElementById('fabNewChat').onclick = () => newChatModal.classList.add('open');
document.getElementById('closeNewChatBtn').onclick = () => newChatModal.classList.remove('open');

// الاتصال بالسيرفر
const serverUrlInput = document.getElementById('serverUrlInput');
const savedServer = localStorage.getItem('zenon_wa_server') || 'http://93.177.64.145:6256';
serverUrlInput.value = savedServer;
connectSocket(savedServer);

document.getElementById('saveServerBtn').onclick = () => {
    const url = serverUrlInput.value.trim();
    if (!url) return;
    localStorage.setItem('zenon_wa_server', url);
    connectSocket(url);
    settingsModal.classList.remove('open');
};

function connectSocket(url) {
    if (socket) socket.disconnect();
    socket = io(url);

    socket.on('status', (st) => {
        if (st === 'connected') connDot.classList.add('online');
        else connDot.classList.remove('online');
    });

    socket.on('pairing-code', (code) => {
        const box = document.getElementById('pairingCodeDisplay');
        box.style.display = 'block';
        box.textContent = code;
    });

    socket.on('chats-sync', (chats) => {
        allChats = chats;
        renderChats();
        if (activeJid) renderMessages(activeJid);
    });

    socket.on('new-message', (msg) => {
        if (msg.jid === activeJid) renderMessages(activeJid);
    });

    socket.on('message-deleted-caught', ({ jid }) => {
        if (jid === activeJid) renderMessages(activeJid);
    });

    socket.on('status-sync', (statuses) => {
        const list = document.getElementById('statusList');
        if (!statuses.length) return;
        list.innerHTML = statuses.map(s => `
            <div class="chat-row">
                <div class="avatar-circle">${s.sender[0]}</div>
                <div class="chat-row-body">
                    <div class="chat-row-top">
                        <span class="chat-row-name">${s.sender}</span>
                        <span class="chat-row-time">${s.time}</span>
                    </div>
                    <div class="chat-row-msg">${s.text}</div>
                </div>
            </div>
        `).join('');
    });

    socket.on('calls-sync', (calls) => {
        const list = document.getElementById('callsList');
        if (!calls.length) return;
        list.innerHTML = calls.map(c => `
            <div class="chat-row">
                <div class="avatar-circle">${c.from[0]}</div>
                <div class="chat-row-body">
                    <div class="chat-row-top">
                        <span class="chat-row-name">${c.from}</span>
                        <span class="chat-row-time">${c.time}</span>
                    </div>
                    <div class="chat-row-msg">${c.isVideo ? '📹 مكالمة فيديو' : '📞 مكالمة صوتية'} (${c.status})</div>
                </div>
            </div>
        `).join('');
    });

    socket.on('error', (err) => alert(err));
}

document.getElementById('getCodeBtn').onclick = () => {
    const phone = document.getElementById('phoneInput').value.trim();
    if (!phone) return alert('أدخل الرقم مع رمز الدولة');
    socket.emit('request-pairing', phone);
};

document.getElementById('startNewChatBtn').onclick = () => {
    const num = document.getElementById('newPhoneInput').value.replace(/[^0-9]/g, '');
    if (!num) return;
    const jid = `${num}@s.whatsapp.net`;
    if (!allChats.find(c => c.jid === jid)) {
        allChats.unshift({ jid, name: num, messages: [], lastMessage: '', time: '' });
    }
    newChatModal.classList.remove('open');
    openChat(jid, num);
};

function renderChats() {
    const q = searchInput.value.toLowerCase();
    const filtered = allChats.filter(c => {
        const matchSearch = (c.name || '').toLowerCase().includes(q) || (c.lastMessage || '').toLowerCase().includes(q);
        if (!matchSearch) return false;
        if (currentFilter === 'unread') return c.unreadCount > 0;
        if (currentFilter === 'groups') return c.isGroup;
        if (currentFilter === 'deleted') return (c.messages || []).some(m => m.isDeleted);
        return true;
    });

    if (!filtered.length) {
        chatsList.innerHTML = '<div class="empty-hint">لا توجد محادثات مطابقة.</div>';
        return;
    }

    chatsList.innerHTML = filtered.map(c => `
        <div class="chat-row" onclick="openChat('${c.jid}', '${(c.name || '').replace(/'/g, '')}')">
            <div class="avatar-circle">${(c.name || 'U')[0].toUpperCase()}</div>
            <div class="chat-row-body">
                <div class="chat-row-top">
                    <span class="chat-row-name">${c.name}</span>
                    <span class="chat-row-time">${c.time || ''}</span>
                </div>
                <div class="chat-row-bottom">
                    <span class="chat-row-msg">${c.lastMessage || ''}</span>
                    ${c.unreadCount > 0 ? `<span class="unread-badge">${c.unreadCount}</span>` : ''}
                </div>
            </div>
        </div>
    `).join('');
}

window.openChat = function(jid, name) {
    activeJid = jid;
    document.getElementById('chatHeaderName').textContent = name;
    document.getElementById('chatHeaderSub').textContent = jid.split('@')[0];
    document.getElementById('chatHeaderAvatar').textContent = (name || 'U')[0].toUpperCase();
    document.getElementById('chatScreen').classList.add('open');
    if (socket) socket.emit('mark-read', jid);
    renderMessages(jid);
};

document.getElementById('closeChatBtn').onclick = () => {
    activeJid = null;
    document.getElementById('chatScreen').classList.remove('open');
};

function renderMessages(jid) {
    const chat = allChats.find(c => c.jid === jid);
    if (!chat || !chat.messages || !chat.messages.length) {
        messagesContainer.innerHTML = '<div class="empty-hint">لا توجد رسائل بعد.</div>';
        return;
    }

    messagesContainer.innerHTML = chat.messages.map(m => `
        <div class="msg-item ${m.fromMe ? 'msg-out' : 'msg-in'} ${m.isDeleted ? 'msg-deleted' : ''}">
            ${m.isDeleted ? '<span class="deleted-tag">🚫 تم حذف هذه الرسالة من الطرف الآخر</span>' : ''}
            <div>${m.text}</div>
            <span class="msg-meta">${m.timestamp}</span>
        </div>
    `).join('');
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
}

document.getElementById('toggleComposerBtn').onclick = () => {
    const box = document.getElementById('extraComposer');
    box.style.display = box.style.display === 'none' ? 'block' : 'none';
};

function sendMessage() {
    if (!socket || !activeJid) return;
    const text = document.getElementById('messageInput').value.trim();
    const buttonText = document.getElementById('btnTextInput').value.trim();
    const buttonUrl = document.getElementById('btnUrlInput').value.trim();
    const ephemeralSeconds = document.getElementById('ephemeralSelect').value;

    if (!text) return;

    socket.emit('send-message', {
        to: activeJid,
        text,
        buttonText: buttonText || null,
        buttonUrl: buttonUrl || null,
        ephemeralSeconds: ephemeralSeconds || null
    });

    document.getElementById('messageInput').value = '';
    document.getElementById('btnTextInput').value = '';
    document.getElementById('btnUrlInput').value = '';
    document.getElementById('extraComposer').style.display = 'none';
}

document.getElementById('sendBtn').onclick = sendMessage;
document.getElementById('messageInput').onkeypress = (e) => {
    if (e.key === 'Enter') sendMessage();
};
