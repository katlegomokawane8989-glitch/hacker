const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const test = require("node:test");

global.utils = {
	log: {
		err() {},
		info() {},
		warn() {}
	}
};
global.GoatBot = { config: { prefix: "-" } };

const { handleMessage, configuredPhoneNumber, reconnectDelay } = require("../bot/login/whatsapp");
const normalizeMessageContent = message => message;

function createSocket() {
	const sent = [];
	return {
		sent,
		async sendMessage(...args) {
			sent.push(args);
		}
	};
}

test("WhatsApp pairing uses the configured number or the built-in fallback", () => {
	const previous = process.env.WHATSAPP_PHONE_NUMBER;
	delete process.env.WHATSAPP_PHONE_NUMBER;
	assert.equal(configuredPhoneNumber(), "27685194675");

	process.env.WHATSAPP_PHONE_NUMBER = "+27 68 519 4675";
	assert.equal(configuredPhoneNumber(), "27685194675");

	if (previous === undefined)
		delete process.env.WHATSAPP_PHONE_NUMBER;
	else
		process.env.WHATSAPP_PHONE_NUMBER = previous;
});

test("WhatsApp reconnect delay backs off and caps at five minutes", () => {
	assert.equal(reconnectDelay(0), 5000);
	assert.equal(reconnectDelay(1), 10000);
	assert.equal(reconnectDelay(2), 20000);
	assert.equal(reconnectDelay(10), 5 * 60 * 1000);
});

test("a bare prefix replies with the menu reminder", async () => {
	const socket = createSocket();
	const message = {
		key: { remoteJid: "27123456789@s.whatsapp.net", fromMe: true },
		message: { conversation: "-" }
	};

	await handleMessage(socket, message, normalizeMessageContent, new Set());

	assert.equal(socket.sent.length, 1);
	assert.equal(socket.sent[0][1].text, "You have typed my prefix command, please use menu to use Katlego Bot V2.");
	assert.equal(socket.sent[0][2].quoted, message);
});

test("the prefix dispatches the ping command and ignores ordinary chat", async () => {
	const socket = createSocket();
	const baseMessage = {
		key: { remoteJid: "27123456789@s.whatsapp.net" }
	};

	await handleMessage(socket, { ...baseMessage, message: { conversation: "hello" } }, normalizeMessageContent, new Set());
	assert.equal(socket.sent.length, 0);

	await handleMessage(socket, {
		key: { ...baseMessage.key, fromMe: true },
		message: { conversation: "-ping" }
	}, normalizeMessageContent, new Set());
	assert.equal(socket.sent.length, 0);

	await handleMessage(socket, { ...baseMessage, message: { conversation: "-ping" } }, normalizeMessageContent, new Set());
	assert.match(socket.sent[0][1].text, /^Pong! Uptime: \d+s$/);
});

test("WhatsApp startup does not require Facebook dev config or account files", () => {
	const source = String.raw`
		const fs = require("fs-extra");
		const path = require("path");
		const originalExistsSync = fs.existsSync.bind(fs);
		fs.existsSync = file => {
			if (/^(config|configCommands)(\.dev)?\.json$|^account(\.dev)?\.txt$/.test(path.basename(String(file)))) return false;
			return originalExistsSync(file);
		};
		process.env.BOT_PLATFORM = "whatsapp";
		const whatsappPath = require.resolve("./bot/login/whatsapp.js");
		require.cache[whatsappPath] = {
			id: whatsappPath,
			filename: whatsappPath,
			loaded: true,
			exports: async () => {
				if (global.GoatBot.config.prefix !== "-") throw new Error("wrong WhatsApp prefix");
				if (global.client.dirAccount !== null) throw new Error("Facebook account file should not be required");
				console.log("WhatsApp defaults loaded");
			}
		};
		require("./Sakura.js");
		setTimeout(() => process.exit(0), 250);
	`;
	const result = spawnSync(process.execPath, ["-e", source], {
		cwd: path.join(__dirname, ".."),
		encoding: "utf8",
		timeout: 10000
	});

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(result.stdout, /WhatsApp defaults loaded/);
});
