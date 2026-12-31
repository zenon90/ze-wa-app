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
    Browsers
} = require('@whiskeysockets/baileys');

// منع السيرفر من الانهيار (Crash) عند حدوث أخطاء شبكة داخل مكتبة واتساب
process.on('uncaughtException', (err) => {
    console.error('Caught Exception:', err.message);
});
process.on('unhandledRejection', (reason) => {
    console.error('Unhandled Rejection:', reason);
});

const app = express();
app.use(cors());
app.use(express.json());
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
let isConnecting = false;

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
                contactsStore[c.id] = c.name || c.notify || c.verifiedName || c.id.split('@')[0];
                if (chatsStore[c.id]) {
                    chatsStore[c.id].name = contactsStore[c.id];
                }
            }
            syncAllToClients();
        });

        sock.ev.on('messaging-history.set', ({ chats, contacts, messages }) => {
            if (contacts) {
                for (const c of contacts) {
                    contactsStore[c.id] = c.name || c.notify || c.verifiedName || c.id.split('@')[0];
                }
            }
            if (chats) {
                for (const chat of chats) {
                    if (chat.id === 'status@broadcast') continue;
                    if (!chatsStore[chat.id]) {
                        chatsStore[chat.id] = {
                            jid: chat.id,
                            name: contactsStore[chat.id] || chat.name || chat.id.split('@')[0],
                            isGroup: chat.id.endsWith('@g.us'),
                            unreadCount: chat.unreadCount || 0,
                            archived: chat.archived || false,
                            lastMessage: '',
                            time: '',
                            messages: []
                        };
                    }
                }
            }
            if (messages) {
                for (const msg of messages) {
                    processIncomingMessage(msg, false);
                }
            }
            syncAllToClients();
        });

        sock.ev.on('chats.upsert', (chats) => {
            for (const chat of chats) {
                if (chat.id === 'status@broadcast') continue;
                if (!chatsStore[chat.id]) {
                    chatsStore[chat.id] = {
                        jid: chat.id,
                        name: contactsStore[chat.id] || chat.name || chat.id.split('@')[0],
                        isGroup: chat.id.endsWith('@g.us'),
                        unreadCount: chat.unreadCount || 0,
                        archived: chat.archived || false,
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
                callsLog.unshift({
                    id: call.id,
                    from: contactsStore[call.from] || call.from.split('@')[0],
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
        console.error('WA Connection Error:', err.message);
    }
}

function processIncomingMessage(msg, emitLive) {
    if (!msg.message) return;
    const jid = msg.key.remoteJid;

    if (jid === 'status@broadcast') {
        const senderJid = msg.key.participant || msg.participant;
        const caption = msg.message.conversation || msg.message.extendedTextMessage?.text || msg.message.imageMessage?.caption || 'حالة جديدة';
        statusUpdates.unshift({
            id: msg.key.id,
            sender: contactsStore[senderJid] || msg.pushName || (senderJid ? senderJid.split('@')[0] : 'جهة اتصال'),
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
        jid: jid,
        fromMe: msg.key.fromMe,
        sender: msg.pushName || contactsStore[jid] || jid.split('@')[0],
        text: text,
        timestamp: formattedTime,
        rawTime: msgTimestamp,
        isDeleted: false
    };

    if (!chatsStore[jid]) {
        chatsStore[jid] = {
            jid,
            name: contactsStore[jid] || (!msg.key.fromMe && msg.pushName ? msg.pushName : jid.split('@')[0]),
            isGroup: jid.endsWith('@g.us'),
            unreadCount: 0,
            archived: false,
            lastMessage: text,
            time: formattedTime,
            rawTime: msgTimestamp,
            messages: []
        };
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

    socket.on('request-sync', () => {
        syncAllToClients();
    });

    socket.on('request-pairing', (phone) => {
        connectToWhatsApp(phone, true);
    });

    socket.on('mark-read', (jid) => {
        if (chatsStore[jid]) {
            chatsStore[jid].unreadCount = 0;
            syncAllToClients();
        }
    });

    socket.on('send-message', async (data) => {
        if (connectionStatus !== 'connected' || !sock) return;
        const { to, text, buttonText, buttonUrl, ephemeralSeconds } = data;
        const jid = to.includes('@') ? to : `${to.replace(/[^0-9]/g, '')}@s.whatsapp.net`;

        try {
            let sentMsg;
            const options = {};
            if (ephemeralSeconds && Number(ephemeralSeconds) > 0) {
                options.ephemeralExpiration = Number(ephemeralSeconds);
            }

            if (buttonText && buttonUrl) {
                const interactiveText = `${text}\n\n🔘 *${buttonText}:*\n${buttonUrl}`;
                sentMsg = await sock.sendMessage(jid, {
                    text: interactiveText,
                    contextInfo: {
                        externalAdReply: {
                            title: buttonText,
                            body: ephemeralSeconds ? `رسالة مؤقتة (${ephemeralSeconds}ث)` : "اضغط للفتح",
                            sourceUrl: buttonUrl,
                            mediaType: 1,
                            renderLargerThumbnail: false
                        }
                    }
                }, options);
            } else if (buttonText) {
                sentMsg = await sock.sendMessage(jid, {
                    text: text,
                    footer: ephemeralSeconds ? `رسالة مؤقتة` : 'Zenon WA',
                    buttons: [{ buttonId: 'btn_1', buttonText: { displayText: buttonText }, type: 1 }],
                    headerType: 1
                }, options);
            } else {
                sentMsg = await sock.sendMessage(jid, { text }, options);
            }

            const now = Date.now();
            const formattedTime = new Date(now).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
            const displayLabel = [
                text,
                buttonText ? `[زر: ${buttonText}]` : '',
                ephemeralSeconds ? `⏳(${ephemeralSeconds}ث)` : ''
            ].filter(Boolean).join(' ');

            const formattedMsg = {
                id: sentMsg.key.id,
                jid: jid,
                fromMe: true,
                sender: 'أنا',
                text: displayLabel,
                timestamp: formattedTime,
                rawTime: now,
                isDeleted: false,
                isEphemeral: Boolean(ephemeralSeconds)
            };

            if (!chatsStore[jid]) {
                chatsStore[jid] = {
                    jid,
                    name: contactsStore[jid] || jid.split('@')[0],
                    isGroup: jid.endsWith('@g.us'),
                    unreadCount: 0,
                    archived: false,
                    messages: []
                };
            }
            chatsStore[jid].messages.push(formattedMsg);
            chatsStore[jid].lastMessage = displayLabel;
            chatsStore[jid].time = formattedTime;
            chatsStore[jid].rawTime = now;

            io.emit('new-message', formattedMsg);
            syncAllToClients();
        } catch (err) {
            socket.emit('error', 'فشل الإرسال: ' + err.message);
        }
    });
});

const initialAuth = path.join(__dirname, 'auth_info_zenon', 'creds.json');
if (fs.existsSync(initialAuth)) {
    connectToWhatsApp();
}

const PORT = process.env.SERVER_PORT || process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => console.log(`Server running on port ${PORT}`));
