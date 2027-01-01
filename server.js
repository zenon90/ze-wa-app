const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const pino = require('pino');
const fs = require('fs');
const path = require('path');
const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    Browsers,
    generateWAMessageFromContent,
    proto
} = require('@whiskeysockets/baileys');

process.on('uncaughtException', (err) => console.error('Exception:', err.message));
process.on('unhandledRejection', (reason) => console.error('Rejection:', reason));

const app = express();
app.use(cors());
app.use(express.json({ limit: '15mb' }));
app.use(express.static(__dirname));

const server = http.createServer(app);
const io = new Server(server, {
    cors: { origin: "*", methods: ["GET", "POST"] }
});

let sock = null;
let connectionStatus = 'disconnected';
let chatsStore = {};
let contactsStore = {};
let statusUpdates = [];
let callsLog = [];
let scheduledQueue = [];
let isConnecting = false;

// استخراج رقم الهاتف الفعلي بدلاً من LID أو JID
function resolvePhoneNumber(jid, remoteJidAlt = null) {
    if (remoteJidAlt && remoteJidAlt.endsWith('@s.whatsapp.net')) {
        return '+' + remoteJidAlt.split('@')[0];
    }
    if (!jid) return '';
    if (jid.endsWith('@g.us')) return jid.split('@')[0];
    if (jid.endsWith('@s.whatsapp.net')) return '+' + jid.split('@')[0];
    if (jid.endsWith('@lid') && sock?.signalRepository?.lidMapping) {
        try {
            const pn = sock.signalRepository.lidMapping.getPNForLID(jid);
            if (pn) return '+' + pn.split('@')[0];
        } catch (e) {}
    }
    return '+' + jid.split('@')[0];
}

// بناء وإرسال الرسائل التفاعلية المتعددة (رد سريع، رابط، قائمة منسدلة) مع المؤقت
async function dispatchMessage(jid, payload) {
    const { text, footer, buttons = [], listTitle, listItems = [], ephemeralSeconds } = payload;
    const options = {};
    if (ephemeralSeconds && Number(ephemeralSeconds) > 0) {
        options.ephemeralExpiration = Number(ephemeralSeconds);
    }

    const nativeButtons = [];

    // إضافة أزرار الرد السريع وأزرار الروابط
    for (let i = 0; i < buttons.length; i++) {
        const b = buttons[i];
        if (!b.text) continue;
        if (b.type === 'url' && b.url) {
            nativeButtons.push({
                name: "cta_url",
                buttonParamsJson: JSON.stringify({
                    display_text: b.text,
                    url: b.url,
                    merchant_url: b.url
                })
            });
        } else {
            nativeButtons.push({
                name: "quick_reply",
                buttonParamsJson: JSON.stringify({
                    display_text: b.text,
                    id: `qr_${Date.now()}_${i}`
                })
            });
        }
    }

    // إضافة زر القائمة المنسدلة (Single Select List) إذا وُجدت عناصر قائمة
    if (listItems && listItems.length > 0) {
        nativeButtons.push({
            name: "single_select",
            buttonParamsJson: JSON.stringify({
                title: listTitle || "عرض القائمة",
                sections: [
                    {
                        title: listTitle || "الخيارات المتاحة",
                        rows: listItems.map((item, idx) => ({
                            header: item.header || "",
                            title: item.title,
                            description: item.description || "",
                            id: `list_${Date.now()}_${idx}`
                        }))
                    }
                ]
            })
        });
    }

    if (nativeButtons.length > 0) {
        const msgContent = generateWAMessageFromContent(jid, {
            viewOnceMessage: {
                message: {
                    messageContextInfo: {
                        deviceListMetadata: {},
                        deviceListMetadataVersion: 2
                    },
                    interactiveMessage: proto.Message.InteractiveMessage.create({
                        body: proto.Message.InteractiveMessage.Body.create({
                            text: text || " "
                        }),
                        footer: proto.Message.InteractiveMessage.Footer.create({
                            text: footer || (ephemeralSeconds ? `⏳ مؤقتة (${ephemeralSeconds}ث)` : "WhatsApp")
                        }),
                        nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
                            buttons: nativeButtons
                        })
                    })
                }
            }
        }, { userJid: sock.user.id, ...options });

        await sock.relayMessage(jid, msgContent.message, { messageId: msgContent.key.id });
        return msgContent;
    } else {
        return await sock.sendMessage(jid, { text }, options);
    }
}

// فحص الرسائل المجدولة كل ثانية
setInterval(async () => {
    if (connectionStatus !== 'connected' || !sock || scheduledQueue.length === 0) return;
    const now = Date.now();
    const ready = scheduledQueue.filter(item => item.sendAt <= now);
    scheduledQueue = scheduledQueue.filter(item => item.sendAt > now);

    for (const item of ready) {
        try {
            const sentMsg = await dispatchMessage(item.jid, item);
            recordOutgoingMessage(item.jid, sentMsg.key.id, item, true);
            io.emit('scheduled-sync', scheduledQueue);
        } catch (err) {
            console.error('Scheduled error:', err.message);
        }
    }
}, 1000);

function recordOutgoingMessage(jid, msgId, payload, wasScheduled = false) {
    const now = Date.now();
    const formattedTime = new Date(now).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
    const phoneDisplay = resolvePhoneNumber(jid);

    const formattedMsg = {
        id: msgId,
        jid,
        fromMe: true,
        sender: 'أنا',
        text: payload.text,
        buttons: payload.buttons || [],
        listTitle: payload.listTitle || '',
        listItems: payload.listItems || [],
        ephemeralSeconds: payload.ephemeralSeconds || null,
        wasScheduled,
        timestamp: formattedTime,
        rawTime: now,
        isDeleted: false
    };

    if (!chatsStore[jid]) {
        chatsStore[jid] = {
            jid,
            phone: phoneDisplay,
            name: contactsStore[jid] || phoneDisplay,
            isGroup: jid.endsWith('@g.us'),
            unreadCount: 0,
            messages: []
        };
    }
    chatsStore[jid].messages.push(formattedMsg);
    chatsStore[jid].lastMessage = payload.text;
    chatsStore[jid].time = formattedTime;
    chatsStore[jid].rawTime = now;

    io.emit('new-message', formattedMsg);
    syncAllToClients();
}

async function connectToWhatsApp(phoneNumber = null, forceReset = false) {
    if (isConnecting && !forceReset) return;
    isConnecting = true;

    const authFolder = path.join(__dirname, 'auth_info_zenon');
    if (forceReset && fs.existsSync(authFolder)) {
        fs.rmSync(authFolder, { recursive: true, force: true });
    }

    if (sock) {
        try {
            sock.ev.removeAllListeners();
            sock.ws.close();
        } catch (e) {}
        sock = null;
    }

    try {
        const { state, saveCreds } = await useMultiFileAuthState(authFolder);
        const { version } = await fetchLatestBaileysVersion();

        sock = makeWASocket({
            version,
            logger: pino({ level: 'silent' }),
            printQRInTerminal: false,
            auth: state,
            browser: Browsers.ubuntu('Chrome'),
            syncFullHistory: false,
            markOnlineOnConnect: false,
            connectTimeoutMs: 60000,
            defaultQueryTimeoutMs: 0,
            keepAliveIntervalMs: 15000,
            getMessage: async () => undefined
        });

        if (phoneNumber && !sock.authState.creds.registered) {
            setTimeout(async () => {
                try {
                    const cleanNumber = phoneNumber.replace(/[^0-9]/g, '');
                    const code = await sock.requestPairingCode(cleanNumber);
                    io.emit('pairing-code', code);
                } catch (err) {
                    io.emit('error', 'فشل استخراج كود الربط: ' + err.message);
                }
            }, 4000);
        }

        sock.ev.on('creds.update', saveCreds);

        sock.ev.on('connection.update', (update) => {
            const { connection, lastDisconnect } = update;
            if (connection === 'close') {
                isConnecting = false;
                connectionStatus = 'disconnected';
                io.emit('status', 'disconnected');
                const statusCode = lastDisconnect?.error?.output?.statusCode;
                const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
                if (shouldReconnect && sock?.authState?.creds?.registered) {
                    setTimeout(() => connectToWhatsApp(), 4000);
                }
            } else if (connection === 'open') {
                isConnecting = false;
                connectionStatus = 'connected';
                io.emit('status', 'connected');
                syncAllToClients();
            }
        });

        sock.ev.on('contacts.upsert', (contacts) => {
            for (const c of contacts) {
                const phone = resolvePhoneNumber(c.id);
                contactsStore[c.id] = c.name || c.notify || c.verifiedName || phone;
                if (chatsStore[c.id]) {
                    chatsStore[c.id].name = contactsStore[c.id];
                    chatsStore[c.id].phone = phone;
                }
            }
            syncAllToClients();
        });

        sock.ev.on('chats.upsert', (chats) => {
            for (const chat of chats) {
                if (chat.id === 'status@broadcast') continue;
                const phone = resolvePhoneNumber(chat.id);
                if (!chatsStore[chat.id]) {
                    chatsStore[chat.id] = {
                        jid: chat.id,
                        phone,
                        name: contactsStore[chat.id] || chat.name || phone,
                        isGroup: chat.id.endsWith('@g.us'),
                        unreadCount: chat.unreadCount || 0,
                        lastMessage: '',
                        time: '',
                        messages: []
                    };
                }
            }
            syncAllToClients();
        });

        sock.ev.on('call', (calls) => {
            for (const call of calls) {
                const phone = resolvePhoneNumber(call.from);
                callsLog.unshift({
                    id: call.id,
                    from: contactsStore[call.from] || phone,
                    phone,
                    jid: call.from,
                    isVideo: call.isVideo,
                    status: call.status,
                    time: new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })
                });
            }
            io.emit('calls-sync', callsLog.slice(0, 50));
        });

        sock.ev.on('messages.upsert', async ({ messages, type }) => {
            for (const msg of messages) {
                processIncomingMessage(msg, type === 'notify');
            }
            syncAllToClients();
        });

        sock.ev.on('messages.update', (updates) => {
            for (const { key, update } of updates) {
                if (update.messageStubType === 1 || update.message === null) {
                    const jid = key.remoteJid;
                    if (chatsStore[jid]) {
                        const targetMsg = chatsStore[jid].messages.find(m => m.id === key.id);
                        if (targetMsg && !targetMsg.isDeleted) {
                            targetMsg.isDeleted = true;
                            io.emit('message-deleted-caught', { jid, msgId: key.id });
                        }
                    }
                }
            }
            syncAllToClients();
        });
    } catch (err) {
        isConnecting = false;
    }
}

function processIncomingMessage(msg, emitLive) {
    if (!msg.message) return;
    const jid = msg.key.remoteJid;
    const phone = resolvePhoneNumber(jid, msg.key.remoteJidAlt);

    if (jid === 'status@broadcast') {
        const senderJid = msg.key.participant || msg.participant;
        const senderPhone = resolvePhoneNumber(senderJid);
        const caption = msg.message.conversation || msg.message.extendedTextMessage?.text || msg.message.imageMessage?.caption || 'حالة جديدة';
        statusUpdates.unshift({
            id: msg.key.id,
            sender: contactsStore[senderJid] || msg.pushName || senderPhone,
            phone: senderPhone,
            text: caption,
            time: new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })
        });
        io.emit('status-sync', statusUpdates.slice(0, 40));
        return;
    }

    if (msg.message.protocolMessage && msg.message.protocolMessage.type === 0) {
        const deletedId = msg.message.protocolMessage.key.id;
        if (chatsStore[jid]) {
            const targetMsg = chatsStore[jid].messages.find(m => m.id === deletedId);
            if (targetMsg) {
                targetMsg.isDeleted = true;
                io.emit('message-deleted-caught', { jid, msgId: deletedId });
            }
        }
        return;
    }

    const text = msg.message.conversation ||
                 msg.message.extendedTextMessage?.text ||
                 msg.message.imageMessage?.caption ||
                 msg.message.videoMessage?.caption ||
                 (msg.message.imageMessage ? '📷 صورة' :
                 msg.message.videoMessage ? '🎥 فيديو' :
                 msg.message.audioMessage ? '🎤 رسالة صوتية' :
                 msg.message.stickerMessage ? '💟 ملصق' : '📎 وسائط');

    const msgTimestamp = msg.messageTimestamp ? Number(msg.messageTimestamp) * 1000 : Date.now();
    const formattedTime = new Date(msgTimestamp).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });

    const formattedMsg = {
        id: msg.key.id,
        jid,
        fromMe: msg.key.fromMe,
        sender: msg.pushName || contactsStore[jid] || phone,
        text,
        buttons: [],
        listItems: [],
        timestamp: formattedTime,
        rawTime: msgTimestamp,
        isDeleted: false
    };

    if (!chatsStore[jid]) {
        chatsStore[jid] = {
            jid,
            phone,
            name: contactsStore[jid] || (!msg.key.fromMe && msg.pushName ? msg.pushName : phone),
            isGroup: jid.endsWith('@g.us'),
            unreadCount: 0,
            lastMessage: text,
            time: formattedTime,
            rawTime: msgTimestamp,
            messages: []
        };
    } else if (phone && phone.startsWith('+')) {
        chatsStore[jid].phone = phone;
    }

    if (!chatsStore[jid].messages.find(m => m.id === formattedMsg.id)) {
        chatsStore[jid].messages.push(formattedMsg);
        chatsStore[jid].messages.sort((a, b) => a.rawTime - b.rawTime);
    }

    const latest = chatsStore[jid].messages[chatsStore[jid].messages.length - 1];
    chatsStore[jid].lastMessage = latest.text;
    chatsStore[jid].time = latest.timestamp;
    chatsStore[jid].rawTime = latest.rawTime;

    if (emitLive) {
        if (!msg.key.fromMe) chatsStore[jid].unreadCount = (chatsStore[jid].unreadCount || 0) + 1;
        io.emit('new-message', formattedMsg);
    }
}

function syncAllToClients() {
    const sortedChats = Object.values(chatsStore).sort((a, b) => (b.rawTime || 0) - (a.rawTime || 0));
    io.emit('chats-sync', sortedChats);
}

io.on('connection', (socket) => {
    socket.emit('status', connectionStatus);
    syncAllToClients();
    socket.emit('status-sync', statusUpdates);
    socket.emit('calls-sync', callsLog);
    socket.emit('scheduled-sync', scheduledQueue);

    socket.on('request-sync', () => syncAllToClients());
    socket.on('request-pairing', (phone) => connectToWhatsApp(phone, true));

    socket.on('mark-read', (jid) => {
        if (chatsStore[jid]) {
            chatsStore[jid].unreadCount = 0;
            syncAllToClients();
        }
    });

    socket.on('send-advanced-message', async (data) => {
        if (connectionStatus !== 'connected' || !sock) return;
        const { to, text, footer, buttons, listTitle, listItems, ephemeralSeconds, scheduleAt } = data;
        const jid = to.includes('@') ? to : `${to.replace(/[^0-9]/g, '')}@s.whatsapp.net`;

        if (scheduleAt && Number(scheduleAt) > Date.now()) {
            const sendAt = Number(scheduleAt);
            scheduledQueue.push({
                id: 'sch_' + Date.now(),
                jid,
                phone: resolvePhoneNumber(jid),
                text,
                footer,
                buttons: buttons || [],
                listTitle: listTitle || '',
                listItems: listItems || [],
                ephemeralSeconds: ephemeralSeconds || null,
                sendAt,
                formattedDate: new Date(sendAt).toLocaleString('ar-EG')
            });
            io.emit('scheduled-sync', scheduledQueue);
            socket.emit('info', 'تمت جدولة الرسالة بنجاح للإرسال في: ' + new Date(sendAt).toLocaleString('ar-EG'));
            return;
        }

        try {
            const sentMsg = await dispatchMessage(jid, data);
            recordOutgoingMessage(jid, sentMsg.key.id, data, false);
        } catch (err) {
            socket.emit('error', 'فشل الإرسال: ' + err.message);
        }
    });

    socket.on('cancel-scheduled', (id) => {
        scheduledQueue = scheduledQueue.filter(item => item.id !== id);
        io.emit('scheduled-sync', scheduledQueue);
    });
});

const initialAuth = path.join(__dirname, 'auth_info_zenon', 'creds.json');
if (fs.existsSync(initialAuth)) connectToWhatsApp();

const PORT = process.env.SERVER_PORT || process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => console.log(`Server running on port ${PORT}`));
