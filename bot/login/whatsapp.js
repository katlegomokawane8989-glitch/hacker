const fs = require("fs");
const path = require("path");
const qrcode = require("qrcode-terminal");
const { log } = global.utils;
const uidCommand = require("../../scripts/cmds/uid.js");
const { createWhatsAppCommands } = require("./whatsapp-commands");

const authDirectory = path.join(process.cwd(), "auth_info_baileys");
const adminsFile = path.join(authDirectory, "admins.json");
const statusReactionFile = path.join(authDirectory, "status-reaction.json");
const prefixSettingsFile = path.join(authDirectory, "prefixes.json");
const economyFile = path.join(authDirectory, "economy.json");
const defaultPrefix = global.GoatBot.config.prefix;
const startedAt = Date.now();
const sourceCommandsDirectory = path.join(__dirname, "../../scripts/cmds");
const sourceCommandNames = new Set(
	fs.readdirSync(sourceCommandsDirectory)
		.filter(file => file.endsWith(".js"))
		.map(file => path.basename(file, ".js").toLowerCase())
);
const defaultPhoneNumber = "27711631388";
const bootstrapAdminNumbers = ["14225552482558"];
const reconnectBaseDelayMs = 5000;
const reconnectMaxDelayMs = 5 * 60 * 1000;
let reconnectTimer = null;
let reconnectAttempts = 0;
const whatsappAliases = new Map(Object.entries(createWhatsAppCommands(defaultPrefix))
	.flatMap(([name, command]) => command.aliases.map(alias => [alias.toLowerCase(), name])));

function reconnectDelay(attempt) {
	return Math.min(reconnectBaseDelayMs * (2 ** attempt), reconnectMaxDelayMs);
}

function unavailableCommandMessage(name, prefix) {
	const menuReminder = `Send ${prefix}menu or ${prefix}help to see available WhatsApp commands.`;
	if (sourceCommandNames.has(name))
		return `The command "${name}" is not available on WhatsApp yet. ${menuReminder}`;
	return `❌ Unknown WhatsApp command "${prefix}${name}". ${menuReminder}`;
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

function isSingleEmoji(value) {
	return typeof value === "string"
		&& [...new Intl.Segmenter("en", { granularity: "grapheme" }).segment(value)].length === 1
		&& /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(value);
}

function loadStatusReactionSettings() {
	if (!fs.existsSync(statusReactionFile))
		return { enabled: false, emoji: "❤️" };

	const settings = JSON.parse(fs.readFileSync(statusReactionFile, "utf8"));
	if (typeof settings.enabled !== "boolean" || !isSingleEmoji(settings.emoji))
		throw new Error(`${statusReactionFile} must contain an enabled boolean and a single emoji`);
	return { enabled: settings.enabled, emoji: settings.emoji };
}

function saveStatusReactionSettings(settings) {
	fs.mkdirSync(authDirectory, { recursive: true });
	fs.writeFileSync(statusReactionFile, `${JSON.stringify(settings, null, 2)}\n`);
}

function loadAdmins() {
	const configured = [
		...bootstrapAdminNumbers,
		...(process.env.WHATSAPP_ADMIN_NUMBERS || "").split(",")
	]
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

function loadPrefixSettings() {
	if (!fs.existsSync(prefixSettingsFile))
		return { systemPrefix: defaultPrefix, chatPrefixes: {} };
	const settings = JSON.parse(fs.readFileSync(prefixSettingsFile, "utf8"));
	if (typeof settings.systemPrefix !== "string" || !/^[^\s]{1,3}$/.test(settings.systemPrefix)
		|| !settings.chatPrefixes || typeof settings.chatPrefixes !== "object"
		|| Array.isArray(settings.chatPrefixes)
		|| Object.values(settings.chatPrefixes).some(prefix =>
			typeof prefix !== "string" || !/^[^\s]{1,3}$/.test(prefix)))
		throw new Error(`${prefixSettingsFile} must contain a systemPrefix and chatPrefixes object`);
	return settings;
}

function savePrefixSettings(settings) {
	fs.mkdirSync(authDirectory, { recursive: true });
	fs.writeFileSync(prefixSettingsFile, `${JSON.stringify(settings, null, 2)}\n`);
}

function loadEconomy() {
	if (!fs.existsSync(economyFile))
		return {};
	const economy = JSON.parse(fs.readFileSync(economyFile, "utf8"));
	if (!economy || typeof economy !== "object" || Array.isArray(economy))
		throw new Error(`${economyFile} must contain a JSON object`);
	for (const [user, account] of Object.entries(economy)) {
		if (!account || !Number.isSafeInteger(account.wallet) || account.wallet < 0
			|| !Number.isSafeInteger(account.bank) || account.bank < 0
			|| (account.lastDaily !== null && typeof account.lastDaily !== "string"))
			throw new Error(`${economyFile} contains an invalid account for ${user}`);
	}
	return economy;
}

function saveEconomy(economy) {
	fs.mkdirSync(authDirectory, { recursive: true });
	fs.writeFileSync(economyFile, `${JSON.stringify(economy, null, 2)}\n`);
}

function getEconomyAccount(economy, userId) {
	if (!userId)
		throw new Error("Could not determine your WhatsApp user ID.");
	if (!economy[userId])
		economy[userId] = { wallet: 0, bank: 0, lastDaily: null };
	return economy[userId];
}

function updateEconomyAccount(economy, userId, updates, persistEconomy) {
	const account = { ...getEconomyAccount(economy, userId), ...updates };
	persistEconomy({ ...economy, [userId]: account });
	economy[userId] = account;
	return account;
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

function userIds(value) {
	if (typeof value === "string")
		return [value];
	if (!value || typeof value !== "object")
		return [];
	return [value.id, value.phoneNumber, value.lid].filter(id => typeof id === "string" && id);
}

function messageContextInfo(content) {
	return content.extendedTextMessage?.contextInfo
		|| content.imageMessage?.contextInfo
		|| content.videoMessage?.contextInfo
		|| content.documentMessage?.contextInfo
		|| {};
}

async function runUidCommand(socket, message, content, args) {
	const chat = message.key.remoteJid;
	const context = messageContextInfo(content);
	const senderIds = userIds(message.key.participant || message.key.remoteJid);
	const senderPhoneJid = typeof message.key.senderPn === "string" ? message.key.senderPn : null;
	if (senderPhoneJid && !senderIds.includes(senderPhoneJid))
		senderIds.push(senderPhoneJid);
	const replyIds = userIds(context.participant || context.remoteJid);
	const replyPhoneJid = typeof context.participantAlt === "string" ? context.participantAlt : null;
	if (replyPhoneJid && !replyIds.includes(replyPhoneJid))
		replyIds.push(replyPhoneJid);
	const mentions = Object.fromEntries((context.mentionedJid || []).flatMap(id =>
		userIds(id).map(userId => [userId, userId])
	));
	const event = {
		isWhatsApp: true,
		senderID: senderIds[0] || "",
		whatsappIds: senderIds,
		mentions,
		messageReply: replyIds.length ? { senderID: replyIds[0], whatsappIds: replyIds } : null
	};
	const commandMessage = {
		reply: text => socket.sendMessage(chat, { text: String(text) }, { quoted: message })
	};
	return uidCommand.onStart({
		message: commandMessage,
		event,
		args,
		getLang: key => uidCommand.langs.en[key]
	});
}

function normalizeJid(jid) {
	return typeof jid === "string" ? jid.replace(/:\d+(?=@)/, "") : "";
}

function matchesBotJid(participant, botJids) {
	return userIds(participant).map(normalizeJid).some(id => botJids.has(id));
}

async function handleGroupParticipantsUpdate(socket, update, admins) {
	if (update.action !== "add")
		return;

	const botJids = new Set([socket.user?.id, socket.user?.lid].map(normalizeJid).filter(Boolean));
	if (!botJids.size || !update.participants?.some(participant => matchesBotJid(participant, botJids)))
		return;
	if (!admins.size) {
		log.warn("WHATSAPP", `Bot was added to group ${update.id}, but no WhatsApp admins are configured for inbox notification.`);
		return;
	}

	let groupName = update.id;
	try {
		const metadata = await socket.groupMetadata(update.id);
		groupName = metadata.subject || groupName;
	}
	catch (err) {
		log.warn("WHATSAPP", `Could not read metadata for group ${update.id}`, err);
	}

	const addedBy = userIds(update.author)[0] || "Unknown WhatsApp user";
	const botId = socket.user?.id || socket.user?.lid || "Unknown";
	const notification = [
		"WhatsApp bot added to a group",
		`Group: ${groupName}`,
		`Group UID: ${update.id}`,
		`Added by: ${addedBy}`,
		`Bot WhatsApp UID: ${botId}`
	].join("\n");

	for (const admin of admins) {
		const number = phoneNumber(admin);
		if (!number)
			continue;
		try {
			await socket.sendMessage(`${number}@s.whatsapp.net`, { text: notification });
		}
		catch (err) {
			log.err("WHATSAPP", `Failed to send group-add notification to admin +${number}`, err);
		}
	}
}

async function handleStatusMessage(socket, message, settings, reactedStatusIds) {
	if (!settings.enabled || message.key?.remoteJid !== "status@broadcast" || message.key.fromMe)
		return false;

	const author = message.key.participant || message.key.participantAlt || message.key.senderPn;
	const messageId = message.key.id;
	if (!author || !messageId) {
		log.warn("WHATSAPP", "Ignoring a status update without an author or message ID.");
		return false;
	}

	const ownJids = new Set([socket.user?.id, socket.user?.lid].map(normalizeJid).filter(Boolean));
	if (ownJids.has(normalizeJid(author)))
		return false;

	const statusId = `${normalizeJid(author)}:${messageId}`;
	if (reactedStatusIds.has(statusId))
		return false;
	reactedStatusIds.add(statusId);
	if (reactedStatusIds.size > 2000)
		reactedStatusIds.delete(reactedStatusIds.values().next().value);

	try {
		await socket.sendMessage("status@broadcast", {
			react: { text: settings.emoji, key: message.key }
		}, { statusJidList: [author] });
		return true;
	}
	catch (err) {
		reactedStatusIds.delete(statusId);
		throw err;
	}
}

function calculate(expression) {
	if (!expression || expression.length > 200)
		throw new Error("Enter an arithmetic expression of at most 200 characters.");
	const tokens = expression.match(/(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|[()+\-*/%^]/gi) || [];
	if (tokens.join("").toLowerCase() !== expression.replace(/\s+/g, "").toLowerCase())
		throw new Error("Use only numbers, parentheses, and + - * / % ^ operators.");

	let index = 0;
	const peek = () => tokens[index];
	const consume = () => tokens[index++];
	const finite = value => {
		if (!Number.isFinite(value))
			throw new Error("The result is not a finite number.");
		return value;
	};
	function parsePrimary() {
		if (peek() === "(") {
			consume();
			const value = parseExpression();
			if (consume() !== ")")
				throw new Error("Check your parentheses.");
			return value;
		}
		const token = consume();
		if (!token || !/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(token))
			throw new Error("Invalid arithmetic expression.");
		return Number(token);
	}
	function parsePower() {
		const base = parsePrimary();
		if (peek() === "^") {
			consume();
			return finite(base ** parseUnary());
		}
		return base;
	}
	function parseUnary() {
		if (peek() === "+") {
			consume();
			return parseUnary();
		}
		if (peek() === "-") {
			consume();
			return -parseUnary();
		}
		return parsePower();
	}
	function parseTerm() {
		let value = parseUnary();
		while (["*", "/", "%"].includes(peek())) {
			const operator = consume();
			const right = parseUnary();
			if ((operator === "/" || operator === "%") && right === 0)
				throw new Error("Division by zero is not allowed.");
			value = finite(operator === "*" ? value * right : operator === "/" ? value / right : value % right);
		}
		return value;
	}
	function parseExpression() {
		let value = parseTerm();
		while (peek() === "+" || peek() === "-") {
			const operator = consume();
			const right = parseTerm();
			value = finite(operator === "+" ? value + right : value - right);
		}
		return value;
	}

	const result = parseExpression();
	if (index !== tokens.length)
		throw new Error("Invalid arithmetic expression.");
	return result;
}

function requireText(text, commandName, commands) {
	if (!text)
		throw new Error(`Usage: ${commands[commandName].usage}`);
	if (text.length > 3000)
		throw new Error("Please keep the input under 3,000 characters.");
	return text;
}

async function runWhatsAppUtility(name, {
	socket, chat, args, argumentText, userId, economy, prefix, persistEconomy
}) {
	const text = argumentText.trim();
	const commands = createWhatsAppCommands(prefix);
	switch (name) {
		case "about":
			return `Goat Bot V2 ${require("../../package.json").version}\nPlatform: WhatsApp`;
		case "uptime": {
			const seconds = Math.floor((Date.now() - startedAt) / 1000);
			const hours = Math.floor(seconds / 3600);
			const minutes = Math.floor((seconds % 3600) / 60);
			return `Uptime: ${hours}h ${minutes}m ${seconds % 60}s`;
		}
		case "time":
		case "date": {
			const timeZone = args[0] || Intl.DateTimeFormat().resolvedOptions().timeZone;
			try {
				const options = name === "time"
					? { timeZone, timeStyle: "long" }
					: { timeZone, dateStyle: "full" };
				return new Intl.DateTimeFormat("en-US", options).format(new Date());
			}
			catch (err) {
				throw new Error(`Unknown time zone "${timeZone}".`);
			}
		}
		case "calc":
			return String(calculate(text));
		case "choose": {
			const options = requireText(text, name, commands).split("|").map(option => option.trim()).filter(Boolean);
			if (options.length < 2)
				throw new Error(`Provide at least two options separated by |. Usage: ${commands.choose.usage}`);
			return `I choose: ${options[Math.floor(Math.random() * options.length)]}`;
		}
		case "coin":
			return Math.random() < 0.5 ? "Heads" : "Tails";
		case "dice": {
			const count = args[0] === undefined ? 1 : Number(args[0]);
			const sides = args[1] === undefined ? 6 : Number(args[1]);
			if (!Number.isInteger(count) || count < 1 || count > 20
				|| !Number.isInteger(sides) || sides < 2 || sides > 1000)
				throw new Error(`Use 1-20 dice and 2-1000 sides. Usage: ${commands.dice.usage}`);
			const rolls = Array.from({ length: count }, () => Math.floor(Math.random() * sides) + 1);
			return `Rolls: ${rolls.join(", ")}\nTotal: ${rolls.reduce((sum, roll) => sum + roll, 0)}`;
		}
		case "reverse":
			return [...requireText(text, name, commands)].reverse().join("");
		case "upper":
			return requireText(text, name, commands).toLocaleUpperCase();
		case "lower":
			return requireText(text, name, commands).toLocaleLowerCase();
		case "count": {
			const input = requireText(text, name, commands);
			const words = input.match(/\S+/g) || [];
			return `Characters: ${[...input].length}\nWords: ${words.length}\nLines: ${input.split(/\r\n|\r|\n/).length}`;
		}
		case "base64": {
			const [operation, ...parts] = args;
			const input = requireText(parts.join(" "), name, commands);
			if (operation === "encode")
				return Buffer.from(input, "utf8").toString("base64");
			if (operation === "decode") {
				try {
					if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(input))
						throw new Error("Invalid Base64.");
					return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(input, "base64"));
				}
				catch (err) {
					throw new Error("That is not valid UTF-8 Base64 text.");
				}
			}
			throw new Error(`Usage: ${commands.base64.usage}`);
		}
		case "groupinfo":
		case "members": {
			if (!chat.endsWith("@g.us"))
				throw new Error("This command can only be used in a WhatsApp group.");
			const metadata = await socket.groupMetadata(chat);
			const participants = metadata.participants || [];
			if (name === "groupinfo") {
				return [
					`Group: ${metadata.subject || "Unnamed group"}`,
					`Group UID: ${chat}`,
					`Members: ${participants.length}`,
					metadata.owner ? `Owner: ${metadata.owner}` : null
				].filter(Boolean).join("\n");
			}
			const memberList = participants.slice(0, 50).map((member, index) => {
				const jid = userIds(member)[0] || "Unknown";
				const displayName = member.notify || member.name || member.verifiedName;
				return `${index + 1}. ${displayName ? `${displayName} — ` : ""}${jid}`;
			});
			if (participants.length > memberList.length)
				memberList.push(`…and ${participants.length - 50} more members.`);
			return `Group members (${participants.length}):\n${memberList.join("\n")}`;
		}
		case "echo":
			return requireText(text, name, commands);
		case "poll": {
			if (!chat.endsWith("@g.us"))
				throw new Error("Polls can only be created in a WhatsApp group.");
			const [question, ...options] = requireText(text, name, commands).split("|").map(part => part.trim());
			const uniqueOptions = [...new Set(options.filter(Boolean))];
			if (!question || uniqueOptions.length < 2 || uniqueOptions.length > 12)
				throw new Error(`Provide a question and 2-12 unique options separated by |. Usage: ${commands.poll.usage}`);
			await socket.sendMessage(chat, {
				poll: { name: question, values: uniqueOptions, selectableCount: 1 }
			});
			return null;
		}
		case "joke":
			return [
				"Why did the scarecrow win an award? Because he was outstanding in his field.",
				"Why don't eggs tell jokes? They might crack each other up.",
				"What do you call a bear with no teeth? A gummy bear."
			][Math.floor(Math.random() * 3)];
		case "random": {
			const min = args[0] === undefined ? 1 : Number(args[0]);
			const max = args[1] === undefined ? 100 : Number(args[1]);
			if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min > max || max - min > 1_000_000_000)
				throw new Error(`Provide integer bounds with a maximum range of 1,000,000,000. Usage: ${commands.random.usage}`);
			return String(Math.floor(Math.random() * (max - min + 1)) + min);
		}
		case "bank": {
			const account = getEconomyAccount(economy, userId);
			const operation = (args[0] || "balance").toLowerCase();
			if (operation === "balance")
				return `Wallet: ${account.wallet} coins\nBank: ${account.bank} coins`;
			const amount = Number(args[1]);
			if (!["deposit", "withdraw"].includes(operation)
				|| !Number.isSafeInteger(amount) || amount <= 0)
				throw new Error(`Usage: ${commands.bank.usage}`);
			let wallet = account.wallet;
			let bank = account.bank;
			if (operation === "deposit") {
				if (wallet < amount)
					throw new Error(`Not enough coins in your wallet. Wallet: ${wallet}.`);
				if (!Number.isSafeInteger(bank + amount))
					throw new Error("That deposit would exceed the bank balance limit.");
				wallet -= amount;
				bank += amount;
			}
			else {
				if (bank < amount)
					throw new Error(`Not enough coins in your bank. Bank: ${bank}.`);
				if (!Number.isSafeInteger(wallet + amount))
					throw new Error("That withdrawal would exceed the wallet balance limit.");
				bank -= amount;
				wallet += amount;
			}
			const updatedAccount = updateEconomyAccount(economy, userId, { wallet, bank }, persistEconomy);
			return `${operation === "deposit" ? "Deposited" : "Withdrew"} ${amount} coins.\nWallet: ${updatedAccount.wallet}\nBank: ${updatedAccount.bank}`;
		}
		case "daily": {
			const account = getEconomyAccount(economy, userId);
			const today = new Date().toISOString().slice(0, 10);
			if (account.lastDaily === today)
				return "You already claimed today's 100 coins. Come back after 00:00 UTC.";
			if (!Number.isSafeInteger(account.wallet + 100))
				throw new Error("Your wallet has reached its balance limit.");
			const updatedAccount = updateEconomyAccount(economy, userId, {
				wallet: account.wallet + 100,
				lastDaily: today
			}, persistEconomy);
			return `Daily reward claimed: 100 coins.\nWallet: ${updatedAccount.wallet}`;
		}
		case "slot": {
			const bet = Number(args[0]);
			if (!Number.isSafeInteger(bet) || bet <= 0)
				throw new Error(`Enter a positive whole-number bet. Usage: ${commands.slot.usage}`);
			const account = getEconomyAccount(economy, userId);
			if (account.wallet < bet)
				throw new Error(`Not enough coins in your wallet. Wallet: ${account.wallet}.`);
			const symbols = ["🍒", "🍋", "🔔", "⭐", "💎"];
			const reels = Array.from({ length: 3 }, () => symbols[Math.floor(Math.random() * symbols.length)]);
			const triple = reels[0] === reels[1] && reels[1] === reels[2];
			const pair = !triple && (reels[0] === reels[1] || reels[0] === reels[2] || reels[1] === reels[2]);
			const winnings = triple ? bet * 5 : pair ? bet * 2 : 0;
			if (!Number.isSafeInteger(winnings) || !Number.isSafeInteger(account.wallet - bet + winnings))
				throw new Error("That bet is too large. Try a smaller amount.");
			const updatedAccount = updateEconomyAccount(economy, userId, {
				wallet: account.wallet - bet + winnings
			}, persistEconomy);
			return `🎰 ${reels.join(" | ")}\n${triple ? `Jackpot! Won ${winnings} coins.` : pair ? `Pair! Won ${winnings} coins.` : `No match. Lost ${bet} coins.`}\nWallet: ${updatedAccount.wallet}`;
		}
		case "profile": {
			const account = getEconomyAccount(economy, userId);
			return `WhatsApp user: ${userId}\nWallet: ${account.wallet} coins\nBank: ${account.bank} coins`;
		}
		case "pair": {
			if (args.length > 1 || (args[0] && !/^\+?\d{7,15}$/.test(args[0])))
				throw new Error("Enter a phone number with country code using 7-15 digits.");
			return [
				"To link a WhatsApp account, set WHATSAPP_PHONE_NUMBER to your number with country code, then restart the bot.",
				"On startup, copy WHATSAPP_PAIRING_CODE from the private server logs and enter it in WhatsApp: Settings → Linked devices → Link a device → Link with phone number instead.",
				args[0] ? `Number to configure: +${phoneNumber(args[0])}` : "Example: WHATSAPP_PHONE_NUMBER=15551234567",
				"Pairing codes are private. Never share them. This command does not link or change accounts while the bot is running."
			].join("\n");
		}
		default:
			return undefined;
	}
}

async function handleMessage(
	socket,
	message,
	normalizeMessageContent,
	admins,
	statusSettings = { enabled: false, emoji: "❤️" },
	persistStatusSettings = saveStatusReactionSettings,
	prefixSettings = { systemPrefix: defaultPrefix, chatPrefixes: {} },
	economy = {},
	persistPrefixSettings = savePrefixSettings,
	persistEconomy = saveEconomy
) {
	const chat = message.key.remoteJid;
	if (!chat || message.message?.protocolMessage)
		return;

	const systemPrefix = prefixSettings.systemPrefix || defaultPrefix;
	const prefix = prefixSettings.chatPrefixes[chat] || systemPrefix;
	const commands = createWhatsAppCommands(prefix);
	const text = messageText(message, normalizeMessageContent).trim();
	if (message.key.fromMe && text !== prefix)
		return;

	if (text === prefix) {
		await socket.sendMessage(chat, {
			text: `🦋 | you are now using goatbot v2 created by KATLEGO, please typed ${prefix}menu / ${prefix}help to see all commands`
		}, { quoted: message });
		return;
	}

	if (!text.startsWith(prefix))
		return;

	const [command = "", ...args] = text.slice(prefix.length).trim().split(/\s+/);
	const inputName = command.toLowerCase();
	const name = whatsappAliases.get(inputName) || inputName;
	const senderNumbers = getSenderNumbers(message);
	const isAdmin = senderNumbers.some(number => admins.has(number));
	let response;

	if (commands[name] && !["help", "ping", "admin", "callad", "uid", "statusreact", "prefix"].includes(name)) {
		try {
			response = await runWhatsAppUtility(name, {
				socket,
				chat,
				args,
				argumentText: text.slice(prefix.length + command.length),
				userId: senderNumbers[0],
				economy,
				prefix,
				persistEconomy
			});
			if (response !== null && response !== undefined)
				await socket.sendMessage(chat, { text: response }, { quoted: message });
		}
		catch (err) {
			log.err("WHATSAPP", `Command ${name} failed`, err);
			await socket.sendMessage(chat, { text: `Couldn't complete ${name}: ${err.message}` }, { quoted: message });
		}
		return;
	}

	switch (name) {
		case "help":
			if (args[0]) {
				const requestedName = args[0].toLowerCase();
				const helpName = whatsappAliases.get(requestedName) || requestedName;
				const help = commands[helpName];
				response = help
					? [
						`╭━━━〔 ${helpName.toUpperCase()} 〕━━━╮`,
						`┃ ${help.description}`,
						`┃ Aliases: ${help.aliases.length ? help.aliases.join(", ") : "None"}`,
						`┃ Usage: ${help.usage}`,
						"╰━━━━━━━━━━━━━━━━━━━━━━╯"
					].join("\n")
					: unavailableCommandMessage(requestedName, prefix);
				break;
			}

			response = [
				"╭━━━〔 KATLEGO BOT V2 〕━━━╮",
				`┃ WhatsApp command guide · Prefix: ${prefix}`,
				`┃ Use ${prefix}help <command> for details`,
				"╰━━━━━━━━━━━━━━━━━━━━━━╯",
				...Object.entries(commands).map(([commandName, help]) =>
					`• ${help.usage}${help.aliases.length ? ` (alias: ${help.aliases.join(", ")})` : ""}\n  ${help.description}`
				),
				"",
				`Tip: send ${prefix}callad <your report> to contact the bot admins privately.`
			].join("\n");
			break;
		case "ping":
			response = `Pong! Uptime: ${Math.floor((Date.now() - startedAt) / 1000)}s`;
			break;
		case "uid":
			return runUidCommand(socket, message, normalizeMessageContent(message.message), args);
		case "callad": {
			const report = text.slice(prefix.length + command.length).trim();
			if (!report) {
				response = `Please include your report. Usage: ${commands.callad.usage}`;
				break;
			}
			if (admins.size === 0) {
				response = "No bot admins are configured to receive reports.";
				break;
			}
			if (!senderNumbers[0]) {
				response = "Could not identify your WhatsApp account, so the report was not sent.";
				break;
			}

			const reportMessage = [
				"📨 BOT REPORT / FEEDBACK",
				`From: +${senderNumbers[0]}`,
				`Chat ID: ${chat}`,
				"",
				report
			].join("\n");
			let delivered = 0;
			const failed = [];
			for (const admin of admins) {
				try {
					await socket.sendMessage(`${admin}@s.whatsapp.net`, { text: reportMessage });
					delivered++;
				}
				catch (err) {
					failed.push({ admin, error: err });
				}
			}

			if (failed.length)
				log.err("WHATSAPP", "Could not deliver report to every bot admin", failed);
			response = delivered
				? `✅ Your report was sent privately to ${delivered} bot admin${delivered === 1 ? "" : "s"}.${failed.length ? ` ${failed.length} delivery${failed.length === 1 ? "" : "ies"} failed.` : ""}`
				: "❌ Could not deliver your report to any bot admin. Please try again later.";
			break;
		}
		case "prefix": {
			const action = args[0];
			if (!action) {
				response = `System prefix: ${systemPrefix}\nThis chat's prefix: ${prefix}`;
				break;
			}
			if (action === "reset" && args.length === 1) {
				try {
					const nextSettings = {
						...prefixSettings,
						chatPrefixes: { ...prefixSettings.chatPrefixes }
					};
					delete nextSettings.chatPrefixes[chat];
					persistPrefixSettings(nextSettings);
					prefixSettings.chatPrefixes = nextSettings.chatPrefixes;
					response = `This chat now uses the system prefix: ${systemPrefix}`;
				}
				catch (err) {
					log.err("WHATSAPP", "Could not save chat prefix", err);
					response = "Could not save the chat prefix. Check the bot's session directory permissions.";
				}
				break;
			}
			const setSystemPrefix = args[1] === "-g";
			if (args.length > (setSystemPrefix ? 2 : 1)
				|| !/^[^\s]{1,3}$/.test(action)
				|| ["reset", "-g"].includes(action)) {
				response = `Usage: ${commands.prefix.usage}\nUse 1-3 non-space characters for a prefix.`;
				break;
			}
			if (setSystemPrefix && !isAdmin) {
				response = "Only a configured bot admin can change the system prefix.";
				break;
			}
			try {
				const nextSettings = {
					...prefixSettings,
					chatPrefixes: { ...prefixSettings.chatPrefixes }
				};
				if (setSystemPrefix) {
					nextSettings.systemPrefix = action;
				}
				else {
					nextSettings.chatPrefixes[chat] = action;
				}
				persistPrefixSettings(nextSettings);
				prefixSettings.systemPrefix = nextSettings.systemPrefix;
				prefixSettings.chatPrefixes = nextSettings.chatPrefixes;
				if (setSystemPrefix)
					global.GoatBot.config.prefix = action;
				response = setSystemPrefix
					? `System prefix changed to: ${action}`
					: `This chat's prefix changed to: ${action}`;
			}
			catch (err) {
				log.err("WHATSAPP", "Could not save prefix settings", err);
				response = "Could not save the prefix. Check the bot's session directory permissions.";
			}
			break;
		}
		case "statusreact": {
			if (!isAdmin) {
				response = "Only a configured bot admin can change automatic status reactions.";
				break;
			}

			const action = args[0]?.toLowerCase();
			if (action === "status") {
				response = `Automatic status reactions are ${statusSettings.enabled ? "on" : "off"} (emoji: ${statusSettings.emoji}).`;
				break;
			}
			if (!["on", "off"].includes(action)) {
				response = `Usage: ${commands.statusreact.usage}`;
				break;
			}
			if (action === "off" && args.length > 1) {
				response = `Usage: ${commands.statusreact.usage}`;
				break;
			}

			const emoji = action === "on" ? args.slice(1).join("") : "";
			if (action === "on" && emoji && !isSingleEmoji(emoji)) {
				response = `Choose a single emoji, for example: ${prefix}statusreact on ❤️`;
				break;
			}
			const nextSettings = {
				enabled: action === "on",
				emoji: emoji || statusSettings.emoji || "❤️"
			};
			try {
				persistStatusSettings(nextSettings);
				Object.assign(statusSettings, nextSettings);
				response = nextSettings.enabled
					? `Automatic status reactions are on (${nextSettings.emoji}).`
					: "Automatic status reactions are off.";
			}
			catch (err) {
				log.err("WHATSAPP", "Could not save status reaction settings", err);
				response = "Could not save status reaction settings. Check the bot's session directory permissions.";
			}
			break;
		}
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
				if (args[0] === "remove" && bootstrapAdminNumbers.map(phoneNumber).includes(number)) {
					response = `+${number} is a primary bot admin and cannot be removed here.`;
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

			response = `Usage: ${commands.admin.usage}`;
			break;
		case "":
			return;
		default:
			response = unavailableCommandMessage(inputName, prefix);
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
	const statusSettings = loadStatusReactionSettings();
	const prefixSettings = loadPrefixSettings();
	const economy = loadEconomy();
	global.GoatBot.config.prefix = prefixSettings.systemPrefix;
	const reactedStatusIds = new Set();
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
		for (const message of messages) {
			try {
				if (message.key?.remoteJid === "status@broadcast") {
					if (type === "notify")
						await handleStatusMessage(socket, message, statusSettings, reactedStatusIds);
					continue;
				}
				if (type === "notify")
					await handleMessage(
						socket,
						message,
						normalizeMessageContent,
						admins,
						statusSettings,
						saveStatusReactionSettings,
						prefixSettings,
						economy
					);
			}
			catch (err) {
				log.err(
					"WHATSAPP",
					message.key?.remoteJid === "status@broadcast"
						? "Failed to react to WhatsApp status"
						: "Failed to handle an incoming message",
					err
				);
			}
		}
	});
	socket.ev.on("group-participants.update", async update => {
		try {
			await handleGroupParticipantsUpdate(socket, update, admins);
		}
		catch (err) {
			log.err("WHATSAPP", "Failed to send group-add inbox notification", err);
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
module.exports.handleGroupParticipantsUpdate = handleGroupParticipantsUpdate;
module.exports.handleStatusMessage = handleStatusMessage;
module.exports.loadAdmins = loadAdmins;
module.exports.commandDefinitions = require("./whatsapp-commands").commandDefinitions;
