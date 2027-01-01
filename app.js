window.pushNavState = function(stateName) {
    history.pushState({ view: stateName }, '', '#' + stateName);
};

window.handleBackNavigation = function() {
    const advancedSheet = document.getElementById('advancedSheet');
    const settingsModal = document.getElementById('settingsModal');
    const newChatModal = document.getElementById('newChatModal');
    const chatScreen = document.getElementById('chatScreen');

    if (advancedSheet.classList.contains('open')) {
        advancedSheet.classList.remove('open');
        return true;
    }
    if (settingsModal.classList.contains('open')) {
        settingsModal.classList.remove('open');
        return true;
    }
    if (newChatModal.classList.contains('open')) {
        newChatModal.classList.remove('open');
        return true;
    }
    if (chatScreen.classList.contains('open')) {
        window.AppState.activeJid = null;
        chatScreen.classList.remove('open');
        return true;
    }
    const activeTab = document.querySelector('.tab-view.active');
    if (activeTab && activeTab.id !== 'tab-chats') {
        document.querySelector('.nav-item[data-tab="tab-chats"]').click();
        return true;
    }
    return false;
};

window.addEventListener('popstate', () => window.handleBackNavigation());

if (window.Capacitor?.Plugins?.App) {
    window.Capacitor.Plugins.App.addListener('backButton', () => {
        if (!window.handleBackNavigation()) {
            window.Capacitor.Plugins.App.exitApp();
        }
    });
}

// السحب للتحديث
let touchStartY = 0;
let isPulling = false;
const pullIndicator = document.createElement('div');
pullIndicator.style.cssText = 'text-align:center;color:#a855f7;font-size:0.85rem;height:0;overflow:hidden;transition:height 0.2s;display:flex;align-items:center;justify-content:center;font-weight:bold;';
pullIndicator.textContent = '↻ اسحب للتحديث...';
document.querySelector('.wa-topbar').insertAdjacentElement('afterend', pullIndicator);

document.addEventListener('touchstart', (e) => {
    const target = document.getElementById('chatScreen').classList.contains('open')
        ? document.getElementById('messagesContainer')
        : document.getElementById('chatsList');
    if (target.scrollTop <= 0) {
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
        pullIndicator.textContent = 'جاري مزامنة المحادثات...';
        if (window.AppState.socket?.connected) {
            window.AppState.socket.emit('request-sync');
        }
        setTimeout(() => {
            pullIndicator.style.height = '0';
        }, 650);
    } else {
        pullIndicator.style.height = '0';
    }
});

// التنقل بين التبويبات السفلية
document.querySelectorAll('.nav-item').forEach(btn => {
    btn.onclick = () => {
        if (btn.dataset.tab !== 'tab-chats') window.pushNavState(btn.dataset.tab);
        document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.tab-view').forEach(t => t.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById(btn.dataset.tab).classList.add('active');
        document.getElementById('pageTitle').textContent = btn.dataset.title;
    };
});

document.getElementById('openScheduledTabBtn').onclick = () => {
    document.querySelector('.nav-item[data-tab="tab-scheduled"]').click();
};

document.getElementById('newScheduledFromTabBtn').onclick = () => {
    window.pushNavState('new-chat');
    document.getElementById('newChatModal').classList.add('open');
};

// الفلاتر والبحث
document.querySelectorAll('.pill').forEach(pill => {
    pill.onclick = () => {
        document.querySelectorAll('.pill').forEach(p => p.classList.remove('active'));
        pill.classList.add('active');
        window.AppState.currentFilter = pill.dataset.filter;
        window.UI.renderChats();
    };
});

document.getElementById('searchInput').oninput = (e) => {
    window.AppState.searchQuery = e.target.value;
    window.UI.renderChats();
};

// الخلفية المخصصة
const wallpaperFileInput = document.getElementById('wallpaperFileInput');
document.getElementById('openWallpaperBtn').onclick = () => wallpaperFileInput.click();
document.getElementById('chatWallpaperBtn').onclick = () => wallpaperFileInput.click();

wallpaperFileInput.onchange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
        try {
            localStorage.setItem('zenon_wa_wallpaper', reader.result);
            window.UI.applySavedWallpaper();
            alert('تم تطبيق الخلفية على الشاشة الرئيسية والمحادثات');
        } catch (err) {
            alert('حجم الصورة كبير جداً، يرجى اختيار صورة أصغر');
        }
    };
    reader.readAsDataURL(file);
};

// النوافذ المنبثقة
document.getElementById('openSettingsBtn').onclick = () => {
    window.pushNavState('settings');
    document.getElementById('settingsModal').classList.add('open');
};
document.getElementById('closeSettingsBtn').onclick = () => {
    document.getElementById('settingsModal').classList.remove('open');
};

document.getElementById('fabNewChat').onclick = () => {
    window.pushNavState('new-chat');
    document.getElementById('newChatModal').classList.add('open');
};
document.getElementById('closeNewChatBtn').onclick = () => {
    document.getElementById('newChatModal').classList.remove('open');
};

document.getElementById('closeChatBtn').onclick = () => {
    window.AppState.activeJid = null;
    document.getElementById('chatScreen').classList.remove('open');
};

// الاتصال بالسيرفر
const serverUrlInput = document.getElementById('serverUrlInput');
const savedServer = localStorage.getItem('zenon_wa_server') || window.location.origin;
serverUrlInput.value = savedServer;

function connectSocket(url) {
    if (window.AppState.socket) window.AppState.socket.disconnect();
    const socket = io(url, { transports: ['websocket', 'polling'], reconnection: true });
    window.AppState.socket = socket;

    const connDot = document.getElementById('connDot');

    socket.on('connect', () => connDot.classList.add('online'));
    socket.on('disconnect', () => connDot.classList.remove('online'));
    socket.on('status', (st) => {
        if (st === 'connected') connDot.classList.add('online');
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
        window.AppState.allChats = chats;
        window.UI.renderChats();
        if (window.AppState.activeJid) window.UI.renderMessages(window.AppState.activeJid);
    });

    socket.on('scheduled-sync', (list) => window.UI.renderScheduled(list));
    socket.on('status-sync', (statuses) => window.UI.renderStatuses(statuses));
    socket.on('calls-sync', (calls) => window.UI.renderCalls(calls));

    socket.on('new-message', (msg) => {
        if (msg.jid === window.AppState.activeJid) window.UI.renderMessages(window.AppState.activeJid);
    });

    socket.on('message-deleted-caught', ({ jid }) => {
        if (jid === window.AppState.activeJid) window.UI.renderMessages(window.AppState.activeJid);
    });

    socket.on('info', (msg) => alert(msg));
    socket.on('error', (err) => {
        alert(err);
        const btn = document.getElementById('getCodeBtn');
        btn.disabled = false;
        btn.textContent = 'طلب كود الربط';
    });
}

document.getElementById('saveServerBtn').onclick = () => {
    const url = serverUrlInput.value.trim();
    if (!url) return alert('أدخل رابط السيرفر أولاً');
    localStorage.setItem('zenon_wa_server', url);
    connectSocket(url);
};

document.getElementById('getCodeBtn').onclick = () => {
    const socket = window.AppState.socket;
    if (!socket || !socket.connected) return alert('التطبيق غير متصل بالسيرفر بعد');
    const phone = document.getElementById('phoneInput').value.replace(/[^0-9]/g, '');
    if (!phone) return alert('أدخل رقم الهاتف مع رمز الدولة');
    const btn = document.getElementById('getCodeBtn');
    btn.disabled = true;
    btn.textContent = 'جاري استخراج الكود...';
    socket.emit('request-pairing', phone);
};

document.getElementById('startNewChatBtn').onclick = () => {
    const num = document.getElementById('newPhoneInput').value.replace(/[^0-9]/g, '');
    if (!num) return;
    const jid = `${num}@s.whatsapp.net`;
    const phone = '+' + num;
    if (!window.AppState.allChats.find(c => c.jid === jid)) {
        window.AppState.allChats.unshift({ jid, phone, name: phone, messages: [], lastMessage: '', time: '' });
    }
    document.getElementById('newChatModal').classList.remove('open');
    window.UI.openChat(jid, phone, phone);
};

window.cancelScheduled = function(id) {
    if (window.AppState.socket) window.AppState.socket.emit('cancel-scheduled', id);
};

// الإرسال السريع من الشريط السفلي
document.getElementById('sendBtn').onclick = () => window.Composer.submitAdvancedMessage();
document.getElementById('messageInput').onkeypress = (e) => {
    if (e.key === 'Enter') window.Composer.submitAdvancedMessage();
};

// تهيئة التطبيق
window.UI.applySavedWallpaper();
window.Composer.init();
connectSocket(savedServer);
