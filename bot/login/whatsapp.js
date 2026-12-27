const fs = require("fs");
const path = require("path");
const qrcode = require("qrcode-terminal");
const { log } = global.utils;

const authDirectory = path.join(process.cwd(), "auth_info_baileys");
const adminsFile = path.join(authDirectory, "admins.json");
const prefix = global.GoatBot.config.prefix;
const startedAt = Date.now();
const defaultPhoneNumber = "27685194675";
const reconnectBaseDelayMs = 5000;
const reconnectMaxDelayMs = 5 * 60 * 1000;
let reconnectTimer = null;
let reconnectAttempts = 0;

function reconnectDelay(attempt) {
	return Math.min(reconnectBaseDelayMs * (2 ** attempt), reconnectMaxDelayMs);
}

function scheduleReconnect(startWhatsApp) {
	if (reconnectTimer)
		return;

	const delay = reconnectDelay(reconnectAttempts++);
	log.warn("WHATSAPP", `Connection closed; reconnecting in ${Math.ceil(delay / 1000)} seconds.`);
	reconnectTimer = setTimeout(() => {
		reconnectTimer = null;
		startWhatsApp().catch(err => {
			log.err("WHATSAPP", "Reconnect failed", err);
			scheduleReconnect(startWhatsApp);
		});
	}, delay);
}

function phoneNumber(value) {
	return String(value || "").replace(/@s\.whatsapp\.net$/, "").replace(/\D/g, "");
}

function configuredPhoneNumber(value) {
	return phoneNumber(value || process.env.WHATSAPP_PHONE_NUMBER || defaultPhoneNumber);
}

function loadAdmins() {
	const configured = (process.env.WHATSAPP_ADMIN_NUMBERS || "")
		.split(",")
		.map(phoneNumber)
		.filter(Boolean);

	if (!fs.existsSync(adminsFile))
		return new Set(configured);

	const saved = JSON.parse(fs.readFileSync(adminsFile, "utf8"));
	if (!Array.isArray(saved) || saved.some(number => typeof number !== "string"))
		throw new Error(`${adminsFile} must contain a JSON array of phone numbers`);

	return new Set([...configured, ...saved.map(phoneNumber)].filter(Boolean));
}

function saveAdmins(admins) {
	fs.mkdirSync(authDirectory, { recursive: true });
	fs.writeFileSync(adminsFile, `${JSON.stringify([...admins].sort(), null, 2)}\n`);
}

function messageText(message, normalizeMessageContent) {
	const content = normalizeMessageContent(message.message);
	if (!content)
		return "";

	return content.conversation
		|| content.extendedTextMessage?.text
		|| content.imageMessage?.caption
		|| content.videoMessage?.caption
		|| content.documentMessage?.caption
		|| content.buttonsResponseMessage?.selectedDisplayText
		|| content.listResponseMessage?.title
		|| "";
}

function getSenderNumbers(message) {
	const key = message.key;
	const senderIds = [
		phoneNumber(key.participant),
		phoneNumber(key.senderPn)
	];
	if (!key.remoteJid?.endsWith("@g.us"))
		senderIds.push(phoneNumber(key.remoteJid));
	return [...new Set(senderIds.filter(Boolean))];
}

async function handleMessage(socket, message, normalizeMessageContent, admins) {
	const chat = message.key.remoteJid;
	if (!chat || message.message?.protocolMessage)
		return;

	const text = messageText(message, normalizeMessageContent).trim();
	if (message.key.fromMe && text !== prefix)
		return;

	if (text === prefix) {
		await socket.sendMessage(chat, {
			text: "You have typed my prefix command, please use menu to use Katlego Bot V2."
		}, { quoted: message });
		return;
	}

	if (!text.startsWith(prefix))
		return;

	const [command = "", ...args] = text.slice(prefix.length).trim().split(/\s+/);
	const name = command.toLowerCase();
	const senderNumbers = getSenderNumbers(message);
	const isAdmin = senderNumbers.some(number => admins.has(number));
	let response;

	switch (name) {
		case "menu":
		case "help":
			response = [
				"Katlego Bot V2 — WhatsApp commands",
				`${prefix}menu — show this menu`,
				`${prefix}help — show this menu`,
				`${prefix}ping — check whether the bot is online`,
				`${prefix}admin list — list bot admins`,
				`${prefix}admin add <phone> — add a bot admin`,
				`${prefix}admin remove <phone> — remove a bot admin`,
				"",
				"More commands are being migrated from the Facebook version."
			].join("\n");
			break;
		case "ping":
			response = `Pong! Uptime: ${Math.floor((Date.now() - startedAt) / 1000)}s`;
			break;
		case "admin":
			if (!isAdmin) {
				response = "Only a configured bot admin can manage admins.";
				break;
			}

			if (args[0] === "list") {
				response = admins.size
					? `Bot admins:\n${[...admins].sort().map(number => `+${number}`).join("\n")}`
					: "No bot admins are configured.";
				break;
			}

			if (["add", "remove"].includes(args[0]) && args[1]) {
				const number = phoneNumber(args[1]);
				if (!number) {
					response = "Provide a valid phone number with country code.";
					break;
				}
				if (args[0] === "remove" && (process.env.WHATSAPP_ADMIN_NUMBERS || "")
					.split(",").map(phoneNumber).includes(number)) {
					response = `+${number} is configured in WHATSAPP_ADMIN_NUMBERS and cannot be removed here.`;
					break;
				}
				if (args[0] === "add")
					admins.add(number);
				else
					admins.delete(number);
				saveAdmins(admins);
				response = args[0] === "add"
					? `Added +${number} as a bot admin.`
					: `Removed +${number} from the bot admins.`;
				break;
			}

			response = `Usage: ${prefix}admin list | add <phone> | remove <phone>`;
			break;
		case "":
			return;
		default:
			response = `That command is not available on WhatsApp yet. Send ${prefix}menu to see migrated commands.`;
	}

	await socket.sendMessage(chat, { text: response }, { quoted: message });
}

async function startWhatsApp() {
	const baileys = await import("@whiskeysockets/baileys");
	const {
		default: makeWASocket,
		DisconnectReason,
		useMultiFileAuthState,
		normalizeMessageContent
	} = baileys;
	const admins = loadAdmins();
	const { state, saveCreds } = await useMultiFileAuthState(authDirectory);
	const pairingNumber = configuredPhoneNumber();
	const pairingCodeOnly = process.env.WHATSAPP_PAIRING_CODE_ONLY === "true"
		|| process.env.RENDER === "true";
	if (pairingCodeOnly && !pairingNumber)
		throw new Error("WHATSAPP_PHONE_NUMBER is required when WHATSAPP_PAIRING_CODE_ONLY=true");
	if (pairingNumber && (pairingNumber.length < 7 || pairingNumber.length > 15))
		throw new Error("WHATSAPP_PHONE_NUMBER must include a valid country code and phone number");
	const socket = makeWASocket({
		auth: state,
		printQRInTerminal: false
	});
	let pairingCodeRequested = false;

	socket.ev.on("creds.update", saveCreds);
	socket.ev.on("connection.update", async ({ connection, lastDisconnect, qr }) => {
		if (qr) {
			if (!state.creds.registered && pairingNumber && !pairingCodeRequested) {
				pairingCodeRequested = true;
				try {
					const code = await socket.requestPairingCode(pairingNumber);
					console.log(`WHATSAPP_PAIRING_CODE: ${code}`);
				}
				catch (err) {
					log.err(
						"WHATSAPP",
						pairingCodeOnly
							? "Could not generate a WhatsApp pairing code"
							: "Could not generate a WhatsApp pairing code; use the QR code instead",
						err
					);
					if (!pairingCodeOnly) {
						console.log("\nScan this QR code in WhatsApp > Linked devices > Link a device:\n");
						qrcode.generate(qr, { small: true });
					}
				}
			}
			else if (!pairingNumber) {
				if (pairingCodeOnly)
					log.err("WHATSAPP", "Set WHATSAPP_PHONE_NUMBER to generate a pairing code");
				else {
					console.log("\nScan this QR code in WhatsApp > Linked devices > Link a device:\n");
					qrcode.generate(qr, { small: true });
				}
			}
		}

		if (connection === "open") {
			if (reconnectTimer) {
				clearTimeout(reconnectTimer);
				reconnectTimer = null;
			}
			reconnectAttempts = 0;
			log.info("WHATSAPP", `Connected as ${socket.user?.id || "WhatsApp account"}`);
			global.GoatBot.botID = socket.user?.id || null;
		}
		else if (connection === "close") {
			const statusCode = lastDisconnect?.error?.output?.statusCode;
			if (statusCode === DisconnectReason.loggedOut) {
				log.err("WHATSAPP", "WhatsApp logged out. Remove the saved session and restart to pair again.");
				return;
			}
			scheduleReconnect(startWhatsApp);
		}
	});
	socket.ev.on("messages.upsert", async ({ messages, type }) => {
		if (type !== "notify")
			return;
		for (const message of messages) {
			try {
				await handleMessage(socket, message, normalizeMessageContent, admins);
			}
			catch (err) {
				log.err("WHATSAPP", "Failed to handle an incoming message", err);
			}
		}
	});

	if (admins.size === 0)
		log.warn("WHATSAPP", "No admins configured. Set WHATSAPP_ADMIN_NUMBERS before using admin management commands.");
}

module.exports = async function () {
	try {
		await startWhatsApp();
	}
	catch (err) {
		log.err("WHATSAPP", "Could not start WhatsApp connection", err);
		scheduleReconnect(startWhatsApp);
	}
};
module.exports.handleMessage = handleMessage;
module.exports.configuredPhoneNumber = configuredPhoneNumber;
module.exports.reconnectDelay = reconnectDelay;
