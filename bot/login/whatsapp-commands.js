const commandDefinitions = {
	help: {
		aliases: ["menu"],
		description: "Show all commands or details for one command.",
		usage: "help [command]"
	},
	ping: { aliases: [], description: "Check whether the bot is online.", usage: "ping" },
	admin: {
		aliases: [],
		description: "List or manage bot admins.",
		usage: "admin list | add <phone> | remove <phone>"
	},
	callad: {
		aliases: ["report"],
		description: "Send a report or feedback privately to the bot admins.",
		usage: "callad <your report>"
	},
	uid: {
		aliases: [],
		description: "Show your WhatsApp ID or IDs for mentioned/replied users.",
		usage: "uid [@mention]"
	},
	about: { aliases: [], description: "Show bot and platform information.", usage: "about" },
	uptime: { aliases: [], description: "Show how long the bot has been online.", usage: "uptime" },
	time: {
		aliases: [],
		description: "Show the current time, optionally in an IANA time zone.",
		usage: "time [time-zone]"
	},
	date: {
		aliases: [],
		description: "Show today's date, optionally in an IANA time zone.",
		usage: "date [time-zone]"
	},
	calc: {
		aliases: [],
		description: "Calculate a basic arithmetic expression.",
		usage: "calc <expression>"
	},
	choose: {
		aliases: [],
		description: "Choose one option from a | separated list.",
		usage: "choose <option 1> | <option 2> | ..."
	},
	coin: { aliases: [], description: "Flip a coin.", usage: "coin" },
	dice: {
		aliases: [],
		description: "Roll dice, optionally with count and sides.",
		usage: "dice [count] [sides]"
	},
	reverse: { aliases: [], description: "Reverse text.", usage: "reverse <text>" },
	upper: { aliases: [], description: "Convert text to uppercase.", usage: "upper <text>" },
	lower: { aliases: [], description: "Convert text to lowercase.", usage: "lower <text>" },
	count: {
		aliases: [],
		description: "Count characters, words, and lines.",
		usage: "count <text>"
	},
	base64: {
		aliases: [],
		description: "Encode or decode UTF-8 text as Base64.",
		usage: "base64 <encode|decode> <text>"
	},
	groupinfo: {
		aliases: [],
		description: "Show information about the current WhatsApp group.",
		usage: "groupinfo"
	},
	members: {
		aliases: [],
		description: "List members of the current WhatsApp group.",
		usage: "members"
	},
	echo: { aliases: [], description: "Repeat the supplied text.", usage: "echo <text>" },
	poll: {
		aliases: [],
		description: "Create a group poll with | separated options.",
		usage: "poll <question> | <option 1> | <option 2> | ..."
	},
	joke: { aliases: [], description: "Get a short, family-friendly joke.", usage: "joke" },
	random: {
		aliases: [],
		description: "Generate a random integer between two bounds.",
		usage: "random [minimum] [maximum]"
	},
	statusreact: {
		aliases: [],
		description: "Enable or disable automatic reactions to new statuses.",
		usage: "statusreact <on|off|status> [emoji]"
	},
	slot: {
		aliases: [],
		description: "Play the slot machine using coins from your wallet.",
		usage: "slot <bet>"
	},
	bank: {
		aliases: [],
		description: "Check, deposit, or withdraw coins.",
		usage: "bank [balance|deposit <amount>|withdraw <amount>]"
	},
	daily: {
		aliases: [],
		description: "Claim 100 coins once per UTC day.",
		usage: "daily"
	},
	pair: {
		aliases: [],
		description: "Show safe steps for linking this bot to a WhatsApp number.",
		usage: "pair [phone-with-country-code]"
	},
	prefix: {
		aliases: [],
		description: "Show or change this chat's prefix; admins can change the system prefix.",
		usage: "prefix [new-prefix|-g|reset]"
	},
	profile: {
		aliases: [],
		description: "Show your wallet and bank balances.",
		usage: "profile"
	}
};

function createWhatsAppCommands(prefix) {
	return Object.fromEntries(Object.entries(commandDefinitions).map(([name, command]) => [
		name,
		{
			...command,
			usage: `${prefix}${command.usage}`
		}
	]));
}

module.exports = { createWhatsAppCommands, commandDefinitions };
