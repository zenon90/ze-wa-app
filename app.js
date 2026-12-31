let socket = null;
let allChats = [];
let activeJid = null;
let currentFilter = 'all';

const pageTitle = document.getElementById('pageTitle');
const connDot = document.getElementById('connDot');
const chatsList = document.getElementById('chatsList');
const searchInput = document.getElementById('searchInput');
const messagesContainer = document.getElementById('messagesContainer');
const tabChats = document.getElementById('tab-chats');
const settingsModal = document.getElementById('settingsModal');
const newChatModal = document.getElementById('newChatModal');
const chatScreen = document.getElementById('chatScreen');

// 1. إدارة زر الرجوع في الهاتف (History API + Capacitor Back Button)
function pushNavState(stateName) {
    history.pushState({ view: stateName }, '', '#' + stateName);
}

function handleBackNavigation() {
    if (settingsModal.classList.contains('open')) {
        settingsModal.classList.remove('open');
        return true;
    }
    if (newChatModal.classList.contains('open')) {
        newChatModal.classList.remove('open');
        return true;
    }
    if (chatScreen.classList.contains('open')) {
        activeJid = null;
        chatScreen.classList.remove('open');
        return true;
    }
    const activeTab = document.querySelector('.tab-view.active');
    if (activeTab && activeTab.id !== 'tab-chats') {
        document.querySelector('.nav-item[data-tab="tab-chats"]').click();
        return true;
    }
    return false;
}

window.addEventListener('popstate', () => {
    handleBackNavigation();
});

if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App) {
    window.Capacitor.Plugins.App.addListener('backButton', () => {
        const handled = handleBackNavigation();
        if (!handled) {
            window.Capacitor.Plugins.App.exitApp();
        }
    });
}

// 2. السحب للتحديث (Pull to Refresh)
let touchStartY = 0;
let isPulling = false;
const pullIndicator = document.createElement('div');
pullIndicator.id = 'pullIndicator';
pullIndicator.style.cssText = 'text-align:center;color:#a855f7;font-size:0.85rem;height:0;overflow:hidden;transition:height 0.2s;display:flex;align-items:center;justify-content:center;font-weight:bold;';
pullIndicator.textContent = '↻ اسحب للتحديث...';
document.querySelector('.wa-topbar').insertAdjacentElement('afterend', pullIndicator);

document.addEventListener('touchstart', (e) => {
    const scrollTarget = chatScreen.classList.contains('open') ? messagesContainer : chatsList;
    if (scrollTarget.scrollTop <= 0) {
        touchStartY = e.touches[0].clientY;
        isPulling = true;
    }
}, { passive: true });

document.addEventListener('touchmove', (e) => {
    if (!isPulling) return;
    const diff = e.touches[0].clientY - touchStartY;
    if (diff > 20 && diff < 120) {
        pullIndicator.style.height = Math.min(diff * 0.5, 42) + 'px';
        pullIndicator.textContent = diff > 75 ? '↻ اترك للتحديث الآن' : '↓ اسحب للتحديث...';
    }
}, { passive: true });

document.addEventListener('touchend', (e) => {
    if (!isPulling) return;
    isPulling = false;
    const diff = e.changedTouches[0].clientY - touchStartY;
    if (diff > 75) {
        pullIndicator.textContent = 'جاري التحديث...';
        if (socket && socket.connected) {
            socket.emit('request-sync');
        }
        setTimeout(() => {
            pullIndicator.style.height = '0';
            if (!socket || !socket.connected) {
                location.reload();
            }
        }, 700);
    } else {
        pullIndicator.style.height = '0';
    }
});

// 3. تطبيق الخلفية المحفوظة على الشاشة الرئيسية للمحادثات وداخل الدردشة
function applySavedWallpaper() {
    const savedWallpaper = localStorage.getItem('zenon_wa_wallpaper');
    if (savedWallpaper) {
        const bgStyle = `linear-gradient(rgba(11,8,18,0.72), rgba(11,8,18,0.72)), url(${savedWallpaper})`;
        if (messagesContainer) {
            messagesContainer.style.backgroundImage = bgStyle;
            messagesContainer.style.backgroundSize = 'cover';
            messagesContainer.style.backgroundPosition = 'center';
        }
        if (tabChats) {
            tabChats.style.backgroundImage = bgStyle;
            tabChats.style.backgroundSize = 'cover';
            tabChats.style.backgroundPosition = 'center';
        }
    }
}
applySavedWallpaper();

// التنقل بين التبويبات السفلية
document.querySelectorAll('.nav-item').forEach(btn => {
    btn.onclick = () => {
        if (btn.dataset.tab !== 'tab-chats') {
            pushNavState(btn.dataset.tab);
        }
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

// تغيير خلفية المحادثات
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
        try {
            localStorage.setItem('zenon_wa_wallpaper', reader.result);
            applySavedWallpaper();
            alert('تم تعيين الخلفية على الشاشة الرئيسية والمحادثات بنجاح');
        } catch (err) {
            alert('حجم الصورة كبير جداً، اختر صورة أصغر حجماً');
        }
    };
    reader.readAsDataURL(file);
};

// أدوات الأعمال السريعة
document.getElementById('toolQuickBtnMsg').onclick = () => {
    pushNavState('new-chat');
    newChatModal.classList.add('open');
    document.getElementById('extraComposer').style.display = 'block';
};
document.getElementById('toolEphemeralMsg').onclick = () => {
    pushNavState('new-chat');
    newChatModal.classList.add('open');
    document.getElementById('extraComposer').style.display = 'block';
    document.getElementById('ephemeralSelect').value = '60';
};

// النوافذ المنبثقة
document.getElementById('openSettingsBtn').onclick = () => {
    pushNavState('settings');
    settingsModal.classList.add('open');
};
document.getElementById('closeSettingsBtn').onclick = () => settingsModal.classList.remove('open');

document.getElementById('fabNewChat').onclick = () => {
    pushNavState('new-chat');
    newChatModal.classList.add('open');
};
document.getElementById('closeNewChatBtn').onclick = () => newChatModal.classList.remove('open');

// الاتصال بالسيرفر
const serverUrlInput = document.getElementById('serverUrlInput');
const savedServer = localStorage.getItem('zenon_wa_server') || 'http://93.177.64.145:6250';
serverUrlInput.value = savedServer;
connectSocket(savedServer);

document.getElementById('saveServerBtn').onclick = () => {
    const url = serverUrlInput.value.trim();
    if (!url) return alert('أدخل رابط السيرفر أولاً');
    localStorage.setItem('zenon_wa_server', url);
    connectSocket(url);
};

function connectSocket(url) {
    if (socket) socket.disconnect();
    socket = io(url, {
        transports: ['websocket', 'polling'],
        reconnection: true
    });

    socket.on('connect', () => {
        connDot.classList.add('online');
        connDot.title = 'متصل بالسيرفر';
    });

    socket.on('disconnect', () => {
        connDot.classList.remove('online');
        connDot.title = 'غير متصل بالسيرفر';
    });

    socket.on('status', (st) => {
        if (st === 'connected') {
            connDot.classList.add('online');
        }
    });

    socket.on('pairing-code', (code) => {
        const box = document.getElementById('pairingCodeDisplay');
        box.style.display = 'block';
        box.textContent = code;
        const btn = document.getElementById('getCodeBtn');
        btn.disabled = false;
        btn.textContent = 'طلب كود الربط';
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

    socket.on('error', (err) => {
        alert(err);
        const btn = document.getElementById('getCodeBtn');
        btn.disabled = false;
        btn.textContent = 'طلب كود الربط';
    });
}

document.getElementById('getCodeBtn').onclick = () => {
    if (!socket || !socket.connected) {
        return alert('التطبيق غير متصل بالسيرفر بعد! تأكد أن الرابط هو http://93.177.64.145:6250 واضغط حفظ والاتصال أولاً.');
    }
    const phone = document.getElementById('phoneInput').value.trim();
    if (!phone) return alert('أدخل الرقم مع رمز الدولة');
    
    const btn = document.getElementById('getCodeBtn');
    btn.disabled = true;
    btn.textContent = 'جاري استخراج الكود...';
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
    pushNavState('chat');
    document.getElementById('chatHeaderName').textContent = name;
    document.getElementById('chatHeaderSub').textContent = jid.split('@')[0];
    document.getElementById('chatHeaderAvatar').textContent = (name || 'U')[0].toUpperCase();
    chatScreen.classList.add('open');
    applySavedWallpaper();
    if (socket) socket.emit('mark-read', jid);
    renderMessages(jid);
};

document.getElementById('closeChatBtn').onclick = () => {
    activeJid = null;
    chatScreen.classList.remove('open');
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
