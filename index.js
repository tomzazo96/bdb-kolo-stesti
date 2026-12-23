
const {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  PermissionFlagsBits
} = require("discord.js");

const Database = require("better-sqlite3");
const fs = require("node:fs");
const path = require("node:path");
const { randomInt } = require("node:crypto");

// Databáze výsledků
const dbPath = process.env.DATABASE_PATH || "./data/kolo.sqlite";
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

const db = new Database(dbPath);
db.pragma("journal_mode = WAL");

db.exec(`
  CREATE TABLE IF NOT EXISTS rounds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    active INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    stopped_at TEXT
  );

  CREATE TABLE IF NOT EXISTS spins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    round_id INTEGER NOT NULL,
    user_id TEXT NOT NULL,
    username TEXT NOT NULL,
    prize INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(round_id, user_id)
  );
`);

const client = new Client({
  intents: [GatewayIntentBits.Guilds]
});

const prizes = [
  5, 5, 5, 5, 5, 5,
  10, 10,
  15, 20, 25
];

const commands = [
  new SlashCommandBuilder()
    .setName("kolo-start")
    .setDescription("Spustí BdB Kolo štěstí"),

  new SlashCommandBuilder()
    .setName("kolo-stop")
    .setDescription("Zastaví BdB Kolo štěstí"),

  new SlashCommandBuilder()
    .setName("kolo-reset")
    .setDescription("Připraví nové kolo"),

  new SlashCommandBuilder()
    .setName("kolo-historie")
    .setDescription("Zobrazí historii výher"),

  new SlashCommandBuilder()
    .setName("kolo-stav")
    .setDescription("Zobrazí stav aktuálního kola")
].map(command =>
  command.setDefaultMemberPermissions(
    PermissionFlagsBits.Administrator
  ).toJSON()
);

function currentRound() {
  return db.prepare(
    "SELECT * FROM rounds ORDER BY id DESC LIMIT 1"
  ).get();
}

function isAdmin(interaction) {
  return interaction.memberPermissions?.has(
    PermissionFlagsBits.Administrator
  );
}

function wheelEmbed(roundId) {
  return new EmbedBuilder()
    .setColor(0xD4AF37)
    .setTitle("🎡 BdB KOLO ŠTĚSTÍ")
    .setDescription(
      "**Jedna otočka. Jedna šance. Jeden výsledek.**\n\n" +
      "🎁 **Možné odměny:**\n\n" +
      "6× 5 mld\n" +
      "2× 10 mld\n" +
      "1× 15 mld\n" +
      "1× 20 mld\n" +
      "1× 25 mld\n" +
      "💎 **JACKPOT**\n\n" +
      "Jackpot má šanci 3 % a jeho hodnota je 50 mld.\n\n" +
      "Každý člen může v tomto kole zatočit pouze jednou."
    )
    .setFooter({ text: `BdB • Kolo č. ${roundId}` });
}

function wheelButton() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("bdb_spin")
      .setLabel("🎡 ROZTOČIT KOLO")
      .setStyle(ButtonStyle.Success)
  );
}

async function announceWheel(channel, roundId) {
  await channel.send({
    embeds: [wheelEmbed(roundId)],
    components: [wheelButton()]
  });
}

client.once("ready", async () => {
  console.log(`BdB Kolo štěstí běží jako ${client.user.tag}`);

  const rest = new REST({ version: "10" })
    .setToken(process.env.DISCORD_TOKEN);

  await rest.put(
    Routes.applicationCommands(process.env.CLIENT_ID),
    { body: commands }
  );

  console.log("Příkazy Discordu byly zaregistrovány.");
});

client.on("interactionCreate", async interaction => {
  try {
    // Administrátorské příkazy
    if (interaction.isChatInputCommand()) {
      if (!isAdmin(interaction)) {
        return interaction.reply({
          content: "❌ Tento příkaz mohou používat pouze správci.",
          ephemeral: true
        });
      }

      const command = interaction.commandName;
      let round = currentRound();

      if (command === "kolo-start") {
        if (round?.active) {
          return interaction.reply({
            content: "⚠️ Kolo už běží.",
            ephemeral: true
          });
        }

        if (!round) {
          const result = db.prepare(
            "INSERT INTO rounds (active, created_at) VALUES (1, ?)"
          ).run(new Date().toISOString());
          round = { id: Number(result.lastInsertRowid) };
        } else {
          db.prepare(
            "UPDATE rounds SET active = 1, stopped_at = NULL WHERE id = ?"
          ).run(round.id);
        }

        await interaction.reply({
          content: `🎡 Kolo č. ${round.id} bylo spuštěno!`
        });

        await announceWheel(interaction.channel, round.id);
        return;
      }

      if (command === "kolo-stop") {
        if (!round?.active) {
          return interaction.reply({
            content: "Kolo právě neběží.",
            ephemeral: true
          });
        }

        db.prepare(
          "UPDATE rounds SET active = 0, stopped_at = ? WHERE id = ?"
        ).run(new Date().toISOString(), round.id);

        return interaction.reply("🛑 BdB Kolo štěstí bylo zastaveno.");
      }

      if (command === "kolo-reset") {
        const result = db.prepare(
          "INSERT INTO rounds (active, created_at) VALUES (0, ?)"
        ).run(new Date().toISOString());

        return interaction.reply(
          `🔄 Připraveno nové kolo č. ${result.lastInsertRowid}. ` +
          "Historie předchozích kol zůstává zachována. Pro spuštění použij /kolo-start."
        );
      }

      if (command === "kolo-stav") {
        if (!round) {
          return interaction.reply("Zatím nebylo vytvořeno žádné kolo.");
        }

        const count = db.prepare(
          "SELECT COUNT(*) AS total FROM spins WHERE round_id = ?"
        ).get(round.id).total;

        return interaction.reply(
          `🎡 **Kolo č. ${round.id}**\n` +
          `Stav: ${round.active ? "🟢 Aktivní" : "🔴 Neaktivní"}\n` +
          `Počet hráčů, kteří zatočili: ${count}`
        );
      }

      if (command === "kolo-historie") {
        const history = db.prepare(`
          SELECT round_id, username, prize, created_at
          FROM spins
          ORDER BY id DESC
          LIMIT 20
        `).all();

        if (!history.length) {
          return interaction.reply("Zatím nemáme žádné zaznamenané výhry.");
        }

        const lines = history.map(item => {
          const date = new Date(item.created_at).toLocaleString("cs-CZ");
          const prize = item.prize === 50
            ? "💎 JACKPOT – 50 mld"
            : `${item.prize} mld`;

          return `Kolo ${item.round_id} • **${item.username}** – ${prize} • ${date}`;
        });

        return interaction.reply({
          content: `📜 **Historie BdB Kola štěstí**\n\n${lines.join("\n")}`,
          ephemeral: true
        });
      }
    }

    // Hráč roztočí kolo
    if (interaction.isButton() && interaction.customId === "bdb_spin") {
      const round = currentRound();

      if (!round?.active) {
        return interaction.reply({
          content: "🛑 Kolo právě není aktivní.",
          ephemeral: true
        });
      }

      const alreadyPlayed = db.prepare(
        "SELECT id FROM spins WHERE round_id = ? AND user_id = ?"
      ).get(round.id, interaction.user.id);

      if (alreadyPlayed) {
        return interaction.reply({
          content: "❌ V tomto kole už jsi svůj pokus využil.",
          ephemeral: true
        });
      }

      // Jackpot má přesně 3% pravděpodobnost.
      // Zbývajících 97 % se rozdělí rovnoměrně mezi 11 slotů.
      const jackpot = randomInt(0, 1000000) < 30000;
      const prize = jackpot
        ? 50
        : prizes[randomInt(0, prizes.length)];

      try {
        db.prepare(`
          INSERT INTO spins
          (round_id, user_id, username, prize, created_at)
          VALUES (?, ?, ?, ?, ?)
        `).run(
          round.id,
          interaction.user.id,
          interaction.user.globalName || interaction.user.username,
          prize,
          new Date().toISOString()
        );
      } catch (error) {
        if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
          return interaction.reply({
            content: "❌ V tomto kole už jsi svůj pokus využil.",
            ephemeral: true
          });
        }
        throw error;
      }

      const reward = jackpot
        ? "💎💎💎 **JACKPOT! VYHRÁVÁŠ 50 MLD!** 💎💎💎"
        : `🎉 Vyhráváš **${prize} mld!**`;

      await interaction.reply({
        content: reward,
        ephemeral: true
      });

      await interaction.channel.send(
        `🎡 ${interaction.user} zatočil kolem!\n${reward}`
      );
    }
  } catch (error) {
    console.error("Chyba:", error);

    if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
      await interaction.reply({
        content: "Nastala chyba. Zkus to prosím znovu.",
        ephemeral: true
      }).catch(() => {});
    }
  }
});
console.log("TOKEN EXISTS:", !!process.env.DISCORD_TOKEN);
console.log("TOKEN LENGTH:", process.env.DISCORD_TOKEN?.length);
console.log("CLIENT_ID EXISTS:", !!process.env.CLIENT_ID);
client.login(process.env.DISCORD_TOKEN);
