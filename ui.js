window.UI = {
    applySavedWallpaper() {
        const savedWallpaper = localStorage.getItem('zenon_wa_wallpaper');
        const messagesContainer = document.getElementById('messagesContainer');
        const tabChats = document.getElementById('tab-chats');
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
    },

    renderChats() {
        const chatsList = document.getElementById('chatsList');
        const q = window.AppState.searchQuery.toLowerCase();
        const filter = window.AppState.currentFilter;

        const filtered = window.AppState.allChats.filter(c => {
            const matchSearch = (c.name || '').toLowerCase().includes(q) ||
                                (c.phone || '').toLowerCase().includes(q) ||
                                (c.lastMessage || '').toLowerCase().includes(q);
            if (!matchSearch) return false;
            if (filter === 'unread') return c.unreadCount > 0;
            if (filter === 'groups') return c.isGroup;
            if (filter === 'deleted') return (c.messages || []).some(m => m.isDeleted);
            return true;
        });

        if (!filtered.length) {
            chatsList.innerHTML = '<div class="empty-hint">لا توجد محادثات مطابقة حالياً.</div>';
            return;
        }

        chatsList.innerHTML = filtered.map(c => {
            const displayPhone = c.phone || ('+' + c.jid.split('@')[0]);
            const displayName = (c.name && c.name !== displayPhone && c.name !== c.jid.split('@')[0]) ? c.name : displayPhone;
            const showSubPhone = displayName !== displayPhone;
            const avatarChar = displayName.replace('+', '')[0]?.toUpperCase() || 'W';

            return `
            <div class="chat-row" onclick="window.UI.openChat('${c.jid}', '${displayName.replace(/'/g, '')}', '${displayPhone}')">
                <div class="avatar-circle">${avatarChar}</div>
                <div class="chat-row-body">
                    <div class="chat-row-top">
                        <span class="chat-row-name" dir="auto">${displayName}</span>
                        <span class="chat-row-time">${c.time || ''}</span>
                    </div>
                    ${showSubPhone ? `<div class="chat-row-phone" dir="ltr" style="text-align:right;">${displayPhone}</div>` : ''}
                    <div class="chat-row-bottom">
                        <span class="chat-row-msg">${c.lastMessage || ''}</span>
                        ${c.unreadCount > 0 ? `<span class="unread-badge">${c.unreadCount}</span>` : ''}
                    </div>
                </div>
            </div>`;
        }).join('');
    },

    openChat(jid, name, phone) {
        window.AppState.activeJid = jid;
        window.pushNavState('chat');
        document.getElementById('chatHeaderName').textContent = name;
        document.getElementById('chatHeaderPhone').textContent = phone || ('+' + jid.split('@')[0]);
        document.getElementById('chatHeaderAvatar').textContent = (name || 'W').replace('+', '')[0]?.toUpperCase() || 'W';
        document.getElementById('chatScreen').classList.add('open');
        this.applySavedWallpaper();
        if (window.AppState.socket) {
            window.AppState.socket.emit('mark-read', jid);
        }
        this.renderMessages(jid);
    },

    renderMessages(jid) {
        const messagesContainer = document.getElementById('messagesContainer');
        const chat = window.AppState.allChats.find(c => c.jid === jid);
        if (!chat || !chat.messages || !chat.messages.length) {
            messagesContainer.innerHTML = '<div class="empty-hint">لا توجد رسائل في هذه المحادثة بعد.</div>';
            return;
        }

        messagesContainer.innerHTML = chat.messages.map(m => {
            const buttonsHtml = (m.buttons && m.buttons.length) ? `
                <div class="bot-buttons-stack">
                    ${m.buttons.map(b => `
                        <div class="bot-btn-preview">
                            ${b.type === 'url' ? '🔗' : '⚡'} ${b.text}
                        </div>
                    `).join('')}
                </div>` : '';

            const listHtml = (m.listItems && m.listItems.length) ? `
                <div class="bot-buttons-stack">
                    <div class="bot-btn-preview">
                        📋 ${m.listTitle || 'قائمة الخيارات'} (${m.listItems.length} عناصر)
                    </div>
                </div>` : '';

            const badgesHtml = (m.ephemeralSeconds || m.wasScheduled) ? `
                <div class="msg-badges-row">
                    ${m.ephemeralSeconds ? `<span class="mini-tag">⏳ مؤقتة (${m.ephemeralSeconds}ث)</span>` : ''}
                    ${m.wasScheduled ? `<span class="mini-tag">⏰ أُرسلت بالجدولة</span>` : ''}
                </div>` : '';

            return `
            <div class="msg-wrapper ${m.fromMe ? 'out' : 'in'}">
                <div class="msg-item ${m.fromMe ? 'msg-out' : 'msg-in'} ${m.isDeleted ? 'msg-deleted' : ''}">
                    ${m.isDeleted ? '<span class="deleted-tag">🚫 تم حذف هذه الرسالة (مسترجعة)</span>' : ''}
                    <div>${m.text}</div>
                    ${badgesHtml}
                    <span class="msg-meta">${m.timestamp} ${m.fromMe ? '✓✓' : ''}</span>
                </div>
                ${buttonsHtml}
                ${listHtml}
            </div>`;
        }).join('');

        messagesContainer.scrollTop = messagesContainer.scrollHeight;
    },

    renderScheduled(list) {
        const container = document.getElementById('scheduledList');
        if (!list || !list.length) {
            container.innerHTML = '<div class="empty-hint">لا توجد رسائل مجدولة قيد الانتظار حالياً.</div>';
            return;
        }

        container.innerHTML = list.map(item => `
            <div class="chat-row" style="justify-content:space-between;background:var(--bg-surface);border-radius:12px;margin-bottom:8px;">
                <div class="chat-row-body">
                    <div class="chat-row-top">
                        <span class="chat-row-name" dir="ltr">${item.phone}</span>
                        <span class="chat-row-time" style="color:#a855f7;font-weight:bold;">⏰ ${item.formattedDate}</span>
                    </div>
                    <div class="chat-row-msg">${item.text}</div>
                    <div class="msg-badges-row">
                        ${(item.buttons && item.buttons.length) ? `<span class="mini-tag">🔘 ${item.buttons.length} أزرار</span>` : ''}
                        ${(item.listItems && item.listItems.length) ? `<span class="mini-tag">📋 قائمة (${item.listItems.length})</span>` : ''}
                        ${item.ephemeralSeconds ? `<span class="mini-tag">⏳ مؤقت ${item.ephemeralSeconds}ث</span>` : ''}
                    </div>
                </div>
                <button class="icon-action" style="color:#fca5a5;" onclick="window.cancelScheduled('${item.id}')" title="إلغاء الجدولة">✕</button>
            </div>
        `).join('');
    },

    renderStatuses(statuses) {
        const list = document.getElementById('statusList');
        if (!statuses || !statuses.length) return;
        list.innerHTML = statuses.map(s => `
            <div class="chat-row">
                <div class="avatar-circle">${(s.sender || 'S')[0].toUpperCase()}</div>
                <div class="chat-row-body">
                    <div class="chat-row-top">
                        <span class="chat-row-name">${s.sender}</span>
                        <span class="chat-row-time">${s.time}</span>
                    </div>
                    <div class="chat-row-msg">${s.text}</div>
                </div>
            </div>
        `).join('');
    },

    renderCalls(calls) {
        const list = document.getElementById('callsList');
        if (!calls || !calls.length) return;
        list.innerHTML = calls.map(c => `
            <div class="chat-row">
                <div class="avatar-circle">${(c.from || 'C')[0].toUpperCase()}</div>
                <div class="chat-row-body">
                    <div class="chat-row-top">
                        <span class="chat-row-name">${c.from}</span>
                        <span class="chat-row-time">${c.time}</span>
                    </div>
                    <div class="chat-row-msg">${c.isVideo ? '📹 مكالمة فيديو' : '📞 مكالمة صوتية'} • ${c.status}</div>
                </div>
            </div>
        `).join('');
    }
};
