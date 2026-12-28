const assert = require("node:assert/strict");
const test = require("node:test");

const commands = new Map([
    ["help", { config: { name: "help", role: 0 } }],
    ["ping", {
        config: {
            name: "ping",
            aliases: ["p"],
            version: "1.0",
            author: "Test",
            countDown: 2,
            role: 0,
            description: { en: "Check the bot response" },
            category: "utility",
            guide: { en: "{pn}" }
        }
    }],
    ["admin", {
        config: {
            name: "admin",
            version: "1.0",
            countDown: 1,
            role: 3,
            description: { en: "Manage bot admins" },
            category: "admin",
            guide: { en: "{pn} list" }
        }
    }]
]);

global.utils = {
    getPrefix: () => "!",
    getStreamsFromAttachment: async attachments => attachments,
    log: { err() {} }
};
global.GoatBot = {
    commands,
    aliases: new Map([["p", "ping"]]),
    config: { adminBot: ["14225552482558"] },
    onReply: new Map()
};

const helpCommand = require("../scripts/cmds/help");
const calladCommand = require("../scripts/cmds/callad");

test("help menu lists prefixed commands and command details explain owner access", async () => {
    const replies = [];
    const message = { reply: response => replies.push(response) };

    await helpCommand.onStart({ message, args: ["c", "UTILITY"], event: { threadID: "thread" }, role: 0 });
    assert.match(replies[0], /Prefix: !/);
    assert.match(replies[0], /!ping \(p\)/);
    assert.doesNotMatch(replies[0], /!admin/);

    await helpCommand.onStart({ message, args: ["admin"], event: { threadID: "thread" }, role: 3 });
    assert.match(replies[1], /Bot Owner/);
    assert.match(replies[1], /USAGE[\s\S]*!admin list/);
});

test("callad sends an attachment-only report to the configured admin inbox", async () => {
    const sent = [];
    const replies = [];
    const attachment = { type: "photo", url: "https://example.test/report.jpg" };

    await calladCommand.onStart({
        args: [],
        commandName: "callad",
        event: {
            senderID: "123",
            threadID: "456",
            isGroup: false,
            messageID: "report-message",
            attachments: [attachment]
        },
        message: { reply: response => replies.push(response) },
        usersData: { getName: async id => `user-${id}` },
        threadsData: {},
        api: {
            sendMessage: async (content, recipient) => {
                sent.push({ content, recipient });
                return { messageID: "admin-inbox-message" };
            }
        },
        getLang: key => key
    });

    assert.equal(sent.length, 1);
    assert.equal(sent[0].recipient, "14225552482558");
    assert.deepEqual(sent[0].content.attachment, [attachment]);
    assert.equal(global.GoatBot.onReply.has("admin-inbox-message"), true);
    assert.equal(replies[0].body, "success");
});
