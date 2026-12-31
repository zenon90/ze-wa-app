const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const pino = require('pino');
const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion
} = require('@whiskeysockets/baileys');

const app = express();
app.use(cors({ origin: "*" }));
app.use(express.json());

// مسار فحص سريع للتأكد من عمل السيرفر على OptikLink
app.get('/', (req, res) => {
    res.send('Zenon WhatsApp Server is Running on OptikLink!');
});

const server = http.createServer(app);
const io = new Server(server, {
    cors: { origin: "*", methods: ["GET", "POST"] },
    transports: ['websocket', 'polling']
});

let sock;
let connectionStatus = 'disconnected';
let syncedChats = new Map();

function formatMessage(msg) {
    const jid = msg.key.remoteJid;
    const text = msg.message?.conversation ||
                 msg.message?.extendedTextMessage?.text ||
                 msg.message?.imageMessage?.caption ||
                 msg.message?.videoMessage?.caption ||
                 '📎 وسائط / رسالة تفاعلية';

    const ts = msg.messageTimestamp ? Number(msg.messageTimestamp) * 1000 : Date.now();
    return {
        id: msg.key.id,
        jid,
        fromMe: Boolean(msg.key.fromMe),
        sender: msg.pushName || jid.split('@')[0],
        text,
        rawTimestamp: ts,
        timestamp: new Date(ts).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })
    };
}

function getSortedChats() {
    return Array.from(syncedChats.values()).sort((a, b) => (b.lastTs || 0) - (a.lastTs || 0));
}

async function connectToWhatsApp(phoneNumber = null) {
    const { state, saveCreds } = await useMultiFileAuthState('auth_info_zenon');
    const { version } = await fetchLatestBaileysVersion();

    sock = makeWASocket({
        version,
        logger: pino({ level: 'silent' }),
        printQRInTerminal: false,
        auth: state,
        browser: ['Zenon Client', 'Chrome', '122.0.0'],
        syncFullHistory: true
    });

    if (phoneNumber && !sock.authState.creds.registered) {
        setTimeout(async () => {
            try {
                const cleanNumber = phoneNumber.replace(/[^0-9]/g, '');
                const code = await sock.requestPairingCode(cleanNumber);
                io.emit('pairing-code', code);
            } catch (err) {
                io.emit('error', 'فشل استخراج كود الربط، تأكد من الرقم مع رمز الدولة');
            }
        }, 3000);
    }

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', (update) => {
        const { connection, lastDisconnect } = update;
        if (connection === 'close') {
            connectionStatus = 'disconnected';
            io.emit('status', 'disconnected');
            const shouldReconnect = lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
            if (shouldReconnect) connectToWhatsApp();
        } else if (connection === 'open') {
            connectionStatus = 'connected';
            io.emit('status', 'connected');
            io.emit('chats-sync', getSortedChats());
        }
    });

    sock.ev.on('messaging-history.set', ({ chats, contacts, messages }) => {
        if (contacts) {
            for (const c of contacts) {
                if (!c.id) continue;
                const existing = syncedChats.get(c.id) || { jid: c.id, messages: [] };
                existing.name = c.name || c.notify || existing.name || c.id.split('@')[0];
                syncedChats.set(c.id, existing);
            }
        }
        if (chats) {
            for (const ch of chats) {
                if (!ch.id || ch.id === 'status@broadcast') continue;
                const existing = syncedChats.get(ch.id) || { jid: ch.id, messages: [] };
                existing.name = ch.name || existing.name || ch.id.split('@')[0];
                syncedChats.set(ch.id, existing);
            }
        }
        if (messages) {
            for (const m of messages) {
                if (!m.message || !m.key.remoteJid || m.key.remoteJid === 'status@broadcast') continue;
                const formatted = formatMessage(m);
                const chat = syncedChats.get(formatted.jid) || { jid: formatted.jid, name: formatted.sender, messages: [] };
                if (!chat.messages.some(x => x.id === formatted.id)) {
                    chat.messages.push(formatted);
                    chat.messages.sort((a, b) => a.rawTimestamp - b.rawTimestamp);
                }
                const last = chat.messages[chat.messages.length - 1];
                chat.lastMessage = last.text;
                chat.time = last.timestamp;
                chat.lastTs = last.rawTimestamp;
                syncedChats.set(formatted.jid, chat);
            }
        }
        io.emit('chats-sync', getSortedChats());
    });

    sock.ev.on('messages.upsert', async ({ messages }) => {
        for (const msg of messages) {
            if (!msg.message || msg.key.remoteJid === 'status@broadcast') continue;
            const formatted = formatMessage(msg);
            const chat = syncedChats.get(formatted.jid) || { jid: formatted.jid, name: formatted.sender, messages: [] };
            if (!chat.messages.some(x => x.id === formatted.id)) {
                chat.messages.push(formatted);
            }
            chat.lastMessage = formatted.text;
            chat.time = formatted.timestamp;
            chat.lastTs = formatted.rawTimestamp;
            syncedChats.set(formatted.jid, chat);

            io.emit('new-message', formatted);
            io.emit('chats-sync', getSortedChats());
        }
    });
}

io.on('connection', (socket) => {
    socket.emit('status', connectionStatus);
    socket.emit('chats-sync', getSortedChats());

    socket.on('request-pairing', (phone) => {
        connectToWhatsApp(phone);
    });

    socket.on('send-message', async (data) => {
        if (connectionStatus !== 'connected' || !sock) return;
        const { to, text, buttonText, buttonUrl } = data;
        const jid = to.includes('@') ? to : `${to.replace(/[^0-9]/g, '')}@s.whatsapp.net`;

        try {
            let sentMsg;
            if (buttonText && buttonUrl) {
                const interactiveText = `${text}\n\n🔗 *${buttonText}:*\n${buttonUrl}`;
                sentMsg = await sock.sendMessage(jid, {
                    text: interactiveText,
                    contextInfo: {
                        externalAdReply: {
                            title: buttonText,
                            body: "اضغط للفتح",
                            sourceUrl: buttonUrl,
                            mediaType: 1,
                            renderLargerThumbnail: false
                        }
                    }
                });
            } else if (buttonText) {
                sentMsg = await sock.sendMessage(jid, {
                    text: text,
                    footer: 'Zenon Client',
                    buttons: [{ buttonId: 'btn_1', buttonText: { displayText: buttonText }, type: 1 }],
                    headerType: 1
                });
            } else {
                sentMsg = await sock.sendMessage(jid, { text });
            }

            const formatted = {
                id: sentMsg.key.id,
                jid,
                fromMe: true,
                sender: 'أنا',
                text: buttonText ? `${text} [زر: ${buttonText}]` : text,
                rawTimestamp: Date.now(),
                timestamp: new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })
            };

            const chat = syncedChats.get(jid) || { jid, name: jid.split('@')[0], messages: [] };
            chat.messages.push(formatted);
            chat.lastMessage = formatted.text;
            chat.time = formatted.timestamp;
            chat.lastTs = formatted.rawTimestamp;
            syncedChats.set(jid, chat);

            io.emit('new-message', formatted);
            io.emit('chats-sync', getSortedChats());
        } catch (err) {
            socket.emit('error', 'فشل إرسال الرسالة: ' + err.message);
        }
    });
});

connectToWhatsApp();

// OptikLink يمرر البورت تلقائياً عبر SERVER_PORT أو PORT
const PORT = process.env.SERVER_PORT || process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on port ${PORT}`);
});
