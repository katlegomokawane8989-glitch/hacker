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

const {
	handleMessage,
	handleGroupParticipantsUpdate,
	handleStatusMessage,
	configuredPhoneNumber,
	reconnectDelay
} = require("../bot/login/whatsapp");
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
	assert.equal(configuredPhoneNumber(), "27711631388");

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

test("a bare prefix replies with the requested greeting and menu reminder", async () => {
	const socket = createSocket();
	const message = {
		key: { remoteJid: "27123456789@s.whatsapp.net", fromMe: true },
		message: { conversation: "-" }
	};

	await handleMessage(socket, message, normalizeMessageContent, new Set());

	assert.equal(socket.sent.length, 1);
	assert.equal(
		socket.sent[0][1].text,
		"🦋 | you are now using goatbot v2 created by KATLEGO, please typed -menu / -help to see all commands"
	);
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

test("menu/help alias lists only WhatsApp commands and their supported aliases", async () => {
	const socket = createSocket();
	const message = {
		key: { remoteJid: "27123456789@s.whatsapp.net" },
		message: { conversation: "-menu" }
	};

	await handleMessage(socket, message, normalizeMessageContent, new Set());

	assert.match(socket.sent[0][1].text, /-help \[command\].*\(alias: menu\)/);
	assert.match(socket.sent[0][1].text, /-ping/);
	assert.match(socket.sent[0][1].text, /-admin list \| add <phone> \| remove <phone>/);
	assert.match(socket.sent[0][1].text, /-callad <your report> \(alias: report\)/);
	assert.match(socket.sent[0][1].text, /-uid \[@mention\]/);
	assert.match(socket.sent[0][1].text, /-statusreact <on\|off\|status> \[emoji\]/);
	assert.match(socket.sent[0][1].text, /-slot <bet>/);
	assert.match(socket.sent[0][1].text, /-bank \[balance\|deposit <amount>\|withdraw <amount>\]/);
	assert.match(socket.sent[0][1].text, /-daily/);
	assert.match(socket.sent[0][1].text, /-pair \[phone-with-country-code\]/);
	assert.match(socket.sent[0][1].text, /-prefix \[new-prefix\|-g\|reset\]/);
	assert.equal((socket.sent[0][1].text.match(/^• -\S+/gm) || []).length, 31);
	assert.doesNotMatch(socket.sent[0][1].text, /More commands are being migrated/);
});

test("help shows command details and unknown commands are not advertised as available", async () => {
	const socket = createSocket();
	const baseMessage = { key: { remoteJid: "27123456789@s.whatsapp.net" } };

	await handleMessage(socket, {
		...baseMessage,
		message: { conversation: "-help ping" }
	}, normalizeMessageContent, new Set());
	assert.match(socket.sent[0][1].text, /Usage: -ping/);

	await handleMessage(socket, {
		...baseMessage,
		message: { conversation: "-spotify" }
	}, normalizeMessageContent, new Set());
	assert.match(socket.sent[1][1].text, /not available on WhatsApp/);
});

test("unknown commands are clearly distinguished from known commands not yet ported to WhatsApp", async () => {
	const socket = createSocket();
	const message = { key: { remoteJid: "27123456789@s.whatsapp.net" } };

	await handleMessage(socket, {
		...message,
		message: { conversation: "-tt" }
	}, normalizeMessageContent, new Set());
	assert.match(socket.sent[0][1].text, /Unknown WhatsApp command "-tt"/);
	assert.match(socket.sent[0][1].text, /-menu or -help/);

	await handleMessage(socket, {
		...message,
		message: { conversation: "-spotify" }
	}, normalizeMessageContent, new Set());
	assert.match(socket.sent[1][1].text, /not available on WhatsApp yet/);
});

test("uid returns WhatsApp JIDs for the sender and mentioned users", async () => {
	const socket = createSocket();
	const baseMessage = {
		key: {
			remoteJid: "120363012345678901@g.us",
			participant: "15551234567@s.whatsapp.net"
		}
	};

	await handleMessage(socket, {
		...baseMessage,
		message: { conversation: "-uid" }
	}, normalizeMessageContent, new Set());
	assert.match(socket.sent[0][1].text, /15551234567@s\.whatsapp\.net/);

	await handleMessage(socket, {
		...baseMessage,
		message: {
			extendedTextMessage: {
				text: "-uid @Jane",
				contextInfo: { mentionedJid: ["15557654321@s.whatsapp.net"] }
			}
		}
	}, normalizeMessageContent, new Set());
	assert.match(socket.sent[1][1].text, /15557654321@s\.whatsapp\.net/);

	await handleMessage(socket, {
		...baseMessage,
		message: {
			extendedTextMessage: {
				text: "-uid",
				contextInfo: {
					participant: "15559876543@s.whatsapp.net",
					quotedMessage: { conversation: "quoted message" }
				}
			}
		}
	}, normalizeMessageContent, new Set());
	assert.match(socket.sent[2][1].text, /15559876543@s\.whatsapp\.net/);
});

test("group-add notification privately reports who added the bot to WhatsApp admins", async () => {
	const socket = createSocket();
	socket.user = { id: "15550000000:2@s.whatsapp.net" };
	socket.groupMetadata = async () => ({ subject: "Example group" });

	await handleGroupParticipantsUpdate(socket, {
		id: "120363012345678901@g.us",
		action: "add",
		author: "15551111111@s.whatsapp.net",
		participants: ["15550000000@s.whatsapp.net"]
	}, new Set(["15559999999"]));

	assert.equal(socket.sent.length, 1);
	assert.equal(socket.sent[0][0], "15559999999@s.whatsapp.net");
	assert.match(socket.sent[0][1].text, /Group: Example group/);
	assert.match(socket.sent[0][1].text, /Added by: 15551111111@s\.whatsapp\.net/);
});

test("group-add notifications ignore events that do not add the bot", async () => {
	const socket = createSocket();
	socket.user = { id: "15550000000@s.whatsapp.net" };

	await handleGroupParticipantsUpdate(socket, {
		id: "120363012345678901@g.us",
		action: "add",
		author: "15551111111@s.whatsapp.net",
		participants: ["15552222222@s.whatsapp.net"]
	}, new Set(["15559999999"]));

	assert.equal(socket.sent.length, 0);
});

test("status reactions send one configured reaction per other person's status", async () => {
	const socket = createSocket();
	socket.user = { id: "15550000000:2@s.whatsapp.net" };
	const reactedStatusIds = new Set();
	const status = {
		key: {
			remoteJid: "status@broadcast",
			participant: "15551111111@s.whatsapp.net",
			id: "status-message-1",
			fromMe: false
		},
		message: { imageMessage: {} }
	};

	assert.equal(await handleStatusMessage(socket, status, { enabled: true, emoji: "🔥" }, reactedStatusIds), true);
	assert.equal(socket.sent[0][0], "status@broadcast");
	assert.equal(socket.sent[0][1].react.text, "🔥");
	assert.equal(socket.sent[0][1].react.key, status.key);
	assert.deepEqual(socket.sent[0][2].statusJidList, ["15551111111@s.whatsapp.net"]);
	assert.equal(await handleStatusMessage(socket, status, { enabled: true, emoji: "🔥" }, reactedStatusIds), false);

	const ownStatus = {
		...status,
		key: { ...status.key, participant: "15550000000@s.whatsapp.net", id: "own-status" }
	};
	assert.equal(await handleStatusMessage(socket, ownStatus, { enabled: true, emoji: "🔥" }, reactedStatusIds), false);
	assert.equal(await handleStatusMessage(socket, status, { enabled: false, emoji: "🔥" }, new Set()), false);
	assert.equal(socket.sent.length, 1);
});

test("statusreact command lets configured admins persist the auto-reaction setting", async () => {
	const socket = createSocket();
	const settings = { enabled: false, emoji: "❤️" };
	let persisted;
	const message = {
		key: { remoteJid: "15559999999@s.whatsapp.net" },
		message: { conversation: "-statusreact on 🔥" }
	};

	await handleMessage(socket, message, normalizeMessageContent, new Set(["15559999999"]), settings, next => {
		persisted = next;
	});
	assert.deepEqual(settings, { enabled: true, emoji: "🔥" });
	assert.deepEqual(persisted, settings);
	assert.match(socket.sent[0][1].text, /reactions are on \(🔥\)/);

	await handleMessage(socket, {
		...message,
		message: { conversation: "-statusreact off" }
	}, normalizeMessageContent, new Set(["15559999999"]), settings, next => {
		persisted = next;
	});
	assert.equal(settings.enabled, false);
	assert.match(socket.sent[1][1].text, /reactions are off/);
});

test("the additional WhatsApp commands execute and validate their inputs", async () => {
	const socket = createSocket();
	const send = async (command, chat = "27123456789@s.whatsapp.net") => {
		await handleMessage(socket, {
			key: { remoteJid: chat },
			message: { conversation: `-${command}` }
		}, normalizeMessageContent, new Set());
		return socket.sent.at(-1);
	};

	assert.match((await send("about"))[1].text, /Platform: WhatsApp/);
	assert.match((await send("uptime"))[1].text, /^Uptime: \d+h \d+m \d+s$/);
	assert.ok((await send("time UTC"))[1].text.length > 0);
	assert.ok((await send("date UTC"))[1].text.length > 0);
	assert.equal((await send("calc 2 * (3 + 4)"))[1].text, "14");
	assert.match((await send("calc process.exit()"))[1].text, /Use only numbers/);
	assert.match((await send("choose red | blue"))[1].text, /^I choose: (red|blue)$/);
	assert.match((await send("coin"))[1].text, /^(Heads|Tails)$/);
	assert.match((await send("dice 2 6"))[1].text, /^Rolls: \d+, \d+\nTotal: \d+$/);
	assert.equal((await send("reverse hello"))[1].text, "olleh");
	assert.equal((await send("upper hello world"))[1].text, "HELLO WORLD");
	assert.equal((await send("lower HELLO WORLD"))[1].text, "hello world");
	assert.equal((await send("count hello world"))[1].text, "Characters: 11\nWords: 2\nLines: 1");
	assert.equal((await send("base64 encode hello"))[1].text, "aGVsbG8=");
	assert.equal((await send("base64 decode aGVsbG8="))[1].text, "hello");
	assert.match((await send("base64 decode !!!"))[1].text, /valid UTF-8 Base64/);
	assert.equal((await send("echo hello WhatsApp"))[1].text, "hello WhatsApp");
	assert.match((await send("joke"))[1].text, /[?.]/);
	assert.match((await send("random 5 5"))[1].text, /^5$/);

	socket.groupMetadata = async () => ({
		subject: "Test group",
		owner: "15550000000@s.whatsapp.net",
		participants: [
			{ id: "15550000000@s.whatsapp.net", notify: "Owner" },
			{ id: "15551111111@s.whatsapp.net", notify: "Member" }
		]
	});
	assert.match((await send("groupinfo", "120363012345678901@g.us"))[1].text, /Group: Test group/);
	assert.match((await send("members", "120363012345678901@g.us"))[1].text, /Member — 15551111111@s\.whatsapp\.net/);
	const poll = await send("poll Lunch? | Pizza | Salad", "120363012345678901@g.us");
	assert.equal(poll[1].poll.name, "Lunch?");
	assert.deepEqual(poll[1].poll.values, ["Pizza", "Salad"]);

	assert.match((await send("groupinfo"))[1].text, /only be used in a WhatsApp group/);
	assert.match((await send("poll Lunch? | Pizza", "120363012345678901@g.us"))[1].text, /2-12 unique options/);
});

test("shared help command declares menu as an alias", () => {
	const helpCommand = require("../scripts/cmds/help");
	assert.deepEqual(helpCommand.config.aliases, ["menu"]);
});

test("the WhatsApp command registry contains 31 commands", () => {
	const { commandDefinitions } = require("../bot/login/whatsapp-commands");
	assert.equal(Object.keys(commandDefinitions).length, 31);
	assert.deepEqual(commandDefinitions.help.aliases, ["menu"]);
	assert.deepEqual(commandDefinitions.callad.aliases, ["report"]);
});

test("the bootstrap WhatsApp admin can list all admins and cannot remove itself", async () => {
	const socket = createSocket();
	const admins = require("../bot/login/whatsapp").loadAdmins();
	assert.ok(admins.has("14225552482558"));
	const send = async command => {
		await handleMessage(socket, {
			key: { remoteJid: "14225552482558@s.whatsapp.net" },
			message: { conversation: `-${command}` }
		}, normalizeMessageContent, admins);
		return socket.sent.at(-1)[1].text;
	};

	assert.match(await send("admin list"), /\+14225552482558/);
	assert.match(await send("admin remove 14225552482558"), /primary bot admin and cannot be removed/);
});

test("callad privately delivers reports to every configured WhatsApp admin", async () => {
	const socket = createSocket();
	const admins = new Set(["14225552482558", "15551234567"]);

	await handleMessage(socket, {
		key: { remoteJid: "27123456789@s.whatsapp.net" },
		message: { conversation: "-callad Please review this report." }
	}, normalizeMessageContent, admins);

	assert.equal(socket.sent.length, 3);
	assert.equal(socket.sent[0][0], "14225552482558@s.whatsapp.net");
	assert.equal(socket.sent[1][0], "15551234567@s.whatsapp.net");
	assert.match(socket.sent[0][1].text, /From: \+27123456789/);
	assert.match(socket.sent[0][1].text, /Please review this report\./);
	assert.match(socket.sent[2][1].text, /sent privately to 2 bot admins/);
});

test("prefix can be changed per chat, reset, and changed system-wide by an admin", async () => {
	const socket = createSocket();
	const admins = new Set(["27123456789"]);
	const prefixSettings = { systemPrefix: "-", chatPrefixes: {} };
	const persisted = [];
	const send = async (command, prefix = "-") => {
		await handleMessage(socket, {
			key: { remoteJid: "27123456789@s.whatsapp.net" },
			message: { conversation: `${prefix}${command}` }
		}, normalizeMessageContent, admins, undefined, undefined, prefixSettings, {}, value => {
			persisted.push(JSON.parse(JSON.stringify(value)));
		});
		return socket.sent.at(-1)?.[1].text;
	};

	assert.match(await send("prefix"), /System prefix: -\nThis chat's prefix: -/);
	assert.match(await send("prefix !"), /changed to: !/);
	assert.match(await send("ping", "!"), /^Pong!/);
	assert.match(await send("prefix reset", "!"), /uses the system prefix: -/);
	assert.match(await send("prefix # -g"), /System prefix changed to: #/);
	assert.match(await send("ping", "#"), /^Pong!/);
	assert.equal(prefixSettings.systemPrefix, "#");
	assert.equal(persisted.length, 3);
});

test("daily, bank, slot, and profile use persisted account balances", async () => {
	const socket = createSocket();
	const today = new Date().toISOString().slice(0, 10);
	const economy = {
		"27123456789": { wallet: 100, bank: 0, lastDaily: null }
	};
	const persisted = [];
	const send = async command => {
		await handleMessage(socket, {
			key: { remoteJid: "27123456789@s.whatsapp.net" },
			message: { conversation: `-${command}` }
		}, normalizeMessageContent, new Set(), undefined, undefined, undefined, economy, undefined, value => {
			persisted.push(JSON.parse(JSON.stringify(value)));
		});
		return socket.sent.at(-1)[1].text;
	};

	assert.match(await send("daily"), /Daily reward claimed: 100 coins/);
	assert.equal(economy["27123456789"].lastDaily, today);
	assert.match(await send("daily"), /already claimed/);
	assert.match(await send("bank deposit 75"), /Deposited 75 coins/);
	assert.equal(economy["27123456789"].bank, 75);
	assert.match(await send("bank withdraw 25"), /Withdrew 25 coins/);
	assert.match(await send("slot 10"), /🎰/);
	assert.match(await send("profile"), /Wallet: \d+ coins\nBank: 50 coins/);
	assert.equal(persisted.length, 4);
});

test("pair validates international numbers and explains startup pairing", async () => {
	const socket = createSocket();
	const send = async command => {
		await handleMessage(socket, {
			key: { remoteJid: "27123456789@s.whatsapp.net" },
			message: { conversation: `-${command}` }
		}, normalizeMessageContent, new Set());
		return socket.sent.at(-1)[1].text;
	};

	assert.match(await send("pair +15551234567"), /Number to configure: \+15551234567/);
	assert.match(await send("pair 123"), /7-15 digits/);
});

test("economy balances are not changed when persistence fails", async () => {
	const socket = createSocket();
	const economy = {
		"27123456789": { wallet: 0, bank: 0, lastDaily: null }
	};
	await handleMessage(socket, {
		key: { remoteJid: "27123456789@s.whatsapp.net" },
		message: { conversation: "-daily" }
	}, normalizeMessageContent, new Set(), undefined, undefined, undefined, economy, undefined, () => {
		throw new Error("disk unavailable");
	});

	assert.match(socket.sent[0][1].text, /Couldn't complete daily/);
	assert.deepEqual(economy["27123456789"], { wallet: 0, bank: 0, lastDaily: null });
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
