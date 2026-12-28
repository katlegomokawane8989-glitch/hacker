const fs = require("fs");
const path = require("path");
const { getPrefix } = global.utils;
const { commands, aliases } = global.GoatBot;

module.exports = {
  config: {
    name: "help",
    aliases: ["menu"],
    version: "3.2",
    author: "NTKhang // xnil6x",
    countDown: 5,
    role: 0,
    description: "View command information with enhanced interface",
    category: "info",
    guide: {
      en: "{pn} [command] - View command details\n{pn} all - View all commands\n{pn} c [category] - View commands in category"
    }
  },

  langs: {
    en: {
      helpHeader: "╭━━━〔 BOT COMMANDS 〕━━━╮\n"
                + "┃ Prefix: {prefix}\n"
                + "┃ Use {prefix}help <command> for details\n"
                + "┃ Use {prefix}help c <category> to browse a category\n"
                + "╰━━━━━━━━━━━━━━━━━━━━━━╯",
      categoryHeader: "\n┌─〔 {category} 〕\n",
      commandItem: "│ {prefix}{name}{aliases}",
      helpFooter: "└────────────────────",
      commandInfo: "╭━━━〔 COMMAND DETAILS 〕━━━╮\n"
                 + "┃ Command: {name}\n"
                 + "┃ Description: {description}\n"
                 + "┃ Category: {category}\n"
                 + "┃ Aliases: {aliases}\n"
                 + "┃ Version: {version}\n"
                 + "┃ Access: {role}\n"
                 + "┃ Cooldown: {countDown}s\n"
                 + "┃ Prefix required: {usePrefix}\n"
                 + "┃ Author: {author}\n"
                 + "╰━━━━━━━━━━━━━━━━━━━━━━━━╯",
      usageHeader: "\n✦ USAGE",
      usageBody: "  {usage}",
      usageFooter: "\n\nTip: use an alias in place of the command name when available.",
      commandNotFound: "⚠️ I couldn't find the command '{command}'. Try {prefix}help to browse commands.",
      doNotHave: "None",
      roleText0: "👥 All Users",
      roleText1: "👑 Group Admins",
      roleText2: "⚡ Bot Admins",
      roleText3: "🛡️ Bot Owner",
      totalCommands: "\n✦ {total} commands shown",
      categoryNotFound: "No commands found in the '{category}' category. Try {prefix}help to see available categories."
    }
  },

  onStart: async function({ message, args, event, threadsData, role }) {
    const { threadID } = event;
    const prefix = getPrefix(threadID);
    const commandName = args[0]?.toLowerCase();
    const bannerPath = path.join(__dirname, "assets", "20250319_111041.png");

    if (commandName === 'c' && args[1]) {
      const categoryArg = args.slice(1).join(" ").toUpperCase();
      const commandsInCategory = [];

      for (const [name, cmd] of commands) {
        if (cmd.config.role > 1 && role < cmd.config.role) continue;
        const category = cmd.config.category?.toUpperCase() || "GENERAL";
        if (category === categoryArg) {
          commandsInCategory.push({ name, aliases: cmd.config.aliases || [] });
        }
      }

      if (commandsInCategory.length === 0) {
        return message.reply(this.langs.en.categoryNotFound
          .replace(/{category}/g, categoryArg)
          .replace(/{prefix}/g, prefix));
      }

      let replyMsg = this.langs.en.helpHeader;
      replyMsg = replyMsg.replace(/{prefix}/g, prefix);
      replyMsg += this.langs.en.categoryHeader.replace(/{category}/g, categoryArg);

      commandsInCategory.sort((a, b) => a.name.localeCompare(b.name)).forEach(cmd => {
        replyMsg += this.langs.en.commandItem
          .replace(/{prefix}/g, prefix)
          .replace(/{name}/g, cmd.name)
          .replace(/{aliases}/g, cmd.aliases.length ? ` (${cmd.aliases.join(", ")})` : "") + "\n";
      });

      replyMsg += this.langs.en.helpFooter;
      replyMsg += this.langs.en.totalCommands.replace(/{total}/g, commandsInCategory.length);

      return message.reply(replyMsg);
    }

    if (!commandName || commandName === 'all') {
      const categories = new Map();

      for (const [name, cmd] of commands) {
        if (cmd.config.role > 1 && role < cmd.config.role) continue;

        const category = cmd.config.category?.toUpperCase() || "GENERAL";
        if (!categories.has(category)) {
          categories.set(category, []);
        }
        categories.get(category).push({ name, aliases: cmd.config.aliases || [] });
      }

      const sortedCategories = [...categories.keys()].sort();
      let replyMsg = this.langs.en.helpHeader.replace(/{prefix}/g, prefix);
      let totalCommands = 0;

      for (const category of sortedCategories) {
        const commandsInCategory = categories.get(category).sort((a, b) => a.name.localeCompare(b.name));
        totalCommands += commandsInCategory.length;

        replyMsg += this.langs.en.categoryHeader.replace(/{category}/g, category);

        commandsInCategory.forEach(cmd => {
          replyMsg += this.langs.en.commandItem
            .replace(/{prefix}/g, prefix)
            .replace(/{name}/g, cmd.name)
            .replace(/{aliases}/g, cmd.aliases.length ? ` (${cmd.aliases.join(", ")})` : "") + "\n";
        });

        replyMsg += this.langs.en.helpFooter;
      }

      replyMsg += this.langs.en.totalCommands.replace(/{total}/g, totalCommands);

      try {
        if (fs.existsSync(bannerPath)) {
          return message.reply({
            body: replyMsg,
            attachment: fs.createReadStream(bannerPath)
          });
        } else {
          return message.reply(replyMsg);
        }
      } catch (e) {
        console.error("Couldn't load help banner:", e);
        return message.reply(replyMsg);
      }
    }

    let cmd = commands.get(commandName) || commands.get(aliases.get(commandName));
    if (!cmd) {
      return message.reply(this.langs.en.commandNotFound
        .replace(/{command}/g, commandName)
        .replace(/{prefix}/g, prefix));
    }

    const config = cmd.config;
    const description = config.description?.en || config.description || "No description";
    const aliasesList = config.aliases?.join(", ") || this.langs.en.doNotHave;
    const category = config.category?.toUpperCase() || "GENERAL";

    let roleText;
    switch(config.role) {
      case 1: roleText = this.langs.en.roleText1; break;
      case 2: roleText = this.langs.en.roleText2; break;
      case 3: roleText = this.langs.en.roleText3; break;
      default: roleText = this.langs.en.roleText0;
    }

    let guide = config.guide?.en || config.usage || config.guide || "No usage guide available";
    if (typeof guide === "object") guide = guide.body;
    guide = guide.replace(/\{prefix\}/g, prefix).replace(/\{name\}/g, config.name).replace(/\{pn\}/g, prefix + config.name);

    let replyMsg = this.langs.en.commandInfo
      .replace(/{name}/g, config.name)
      .replace(/{description}/g, description)
      .replace(/{category}/g, category)
      .replace(/{aliases}/g, aliasesList)
      .replace(/{version}/g, config.version)
      .replace(/{role}/g, roleText)
      .replace(/{countDown}/g, config.countDown || 1)
      .replace(/{usePrefix}/g, typeof config.usePrefix === "boolean" ? (config.usePrefix ? "✅ Yes" : "❌ No") : "❓ Unknown")
      .replace(/{author}/g, config.author || "Unknown");

    replyMsg += this.langs.en.usageHeader + "\n" +
                this.langs.en.usageBody.replace(/{usage}/g, guide.split("\n").join("\n  ")) +
                this.langs.en.usageFooter;

    return message.reply(replyMsg);
  }
};
