const {
  Client,
  GatewayIntentBits,
  Partials,
  REST,
  Routes,
  SlashCommandBuilder,
  PermissionFlagsBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle
} = require('discord.js');
const { createClient } = require('@supabase/supabase-js');
const express = require('express');

// Keep-alive web server for Render
const app = express();
app.get('/', (req, res) => res.send('Discord Application Bot is online!'));
app.listen(process.env.PORT || 3000, () => console.log('Healthcheck server running'));

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.MessageContent
  ],
  partials: [Partials.Channel]
});

const activeSessions = new Set();

async function startApplicationFlow(user, guild) {
  if (!guild) {
    return { error: 'Please use this inside a server.' };
  }

  if (activeSessions.has(user.id)) {
    return { error: 'You already have an active application in your DMs!' };
  }

  const { data: form, error } = await supabase
    .from('forms')
    .select('*')
    .eq('guild_id', guild.id)
    .single();

  if (error || !form || !form.questions || form.questions.length === 0) {
    return { error: 'Applications are not configured for this server yet. Please contact an administrator.' };
  }

  activeSessions.add(user.id);

  try {
    const dmChannel = await user.createDM();
    const answers = [];

    const startEmbed = new EmbedBuilder()
      .setTitle(`Application for ${guild.name}`)
      .setDescription('Please answer the following questions one by one.\nType `cancel` at any time to stop.')
      .setColor(0x5865F2);

    await dmChannel.send({ embeds: [startEmbed] });

    for (let i = 0; i < form.questions.length; i++) {
      const questionEmbed = new EmbedBuilder()
        .setTitle(`Question ${i + 1} of ${form.questions.length}`)
        .setDescription(form.questions[i])
        .setColor(0x5865F2);

      await dmChannel.send({ embeds: [questionEmbed] });

      const collected = await dmChannel.awaitMessages({
        filter: (m) => m.author.id === user.id,
        max: 1,
        time: 10 * 60 * 1000, // 10 minutes per question
        errors: ['time']
      });

      const answerText = collected.first().content;
      if (answerText.toLowerCase() === 'cancel') {
        await dmChannel.send('Your application has been cancelled.');
        return { ok: true };
      }

      answers.push({ question: form.questions[i], answer: answerText });
    }

    const logChannel = await client.channels.fetch(form.log_channel_id).catch(() => null);
    if (!logChannel) {
      await dmChannel.send('Your answers were recorded, but the staff review channel could not be found.');
      return { ok: true };
    }

    const reviewEmbed = new EmbedBuilder()
      .setTitle('New Application Submitted')
      .setAuthor({ name: `${user.tag} (${user.id})`, iconURL: user.displayAvatarURL() })
      .setColor(0xFEE75C)
      .setTimestamp();

    answers.forEach((item, idx) => {
      reviewEmbed.addFields({
        name: `${idx + 1}. ${item.question}`,
        value: item.answer.slice(0, 1024)
      });
    });

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`app_accept_${user.id}`)
        .setLabel('Accept')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`app_deny_${user.id}`)
        .setLabel('Deny')
        .setStyle(ButtonStyle.Danger)
    );

    await logChannel.send({ embeds: [reviewEmbed], components: [row] });
    await dmChannel.send('Thank you! Your application has been submitted to the staff team.');
    return { ok: true };
  } catch (err) {
    await user.send('Your application timed out or could not be completed. Please try again.').catch(() => {});
    return { ok: true };
  } finally {
    activeSessions.delete(user.id);
  }
}

client.once('ready', async () => {
  console.log(`Logged in as ${client.user.tag}`);

  const commands = [
    new SlashCommandBuilder()
      .setName('apply')
      .setDescription('Start an application in your DMs')
      .toJSON(),
    new SlashCommandBuilder()
      .setName('setup-panel')
      .setDescription('Post an application panel with an Apply button in this channel')
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
      .addStringOption((option) =>
        option
          .setName('title')
          .setDescription('Optional custom title for the panel')
          .setRequired(false)
      )
      .addStringOption((option) =>
        option
          .setName('description')
          .setDescription('Optional custom description for the panel')
          .setRequired(false)
      )
      .toJSON()
  ];

  const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
  try {
    await rest.put(Routes.applicationCommands(client.user.id), { body: commands });
    console.log('Slash commands registered.');
  } catch (err) {
    console.error('Error registering commands:', err);
  }
});

client.on('interactionCreate', async (interaction) => {
  // Handle /apply command
  if (interaction.isChatInputCommand() && interaction.commandName === 'apply') {
    if (!interaction.guild) {
      return interaction.reply({ content: 'Please use this command inside a server.', ephemeral: true });
    }

    if (activeSessions.has(interaction.user.id)) {
      return interaction.reply({ content: 'You already have an active application in your DMs!', ephemeral: true });
    }

    await interaction.reply({ content: 'Check your DMs to start your application!', ephemeral: true });
    await startApplicationFlow(interaction.user, interaction.guild);
  }

  // Handle /setup-panel command
  if (interaction.isChatInputCommand() && interaction.commandName === 'setup-panel') {
    if (!interaction.guild) {
      return interaction.reply({ content: 'Please use this command inside a server.', ephemeral: true });
    }

    const customTitle = interaction.options.getString('title') || 'Team Applications';
    const customDescription =
      interaction.options.getString('description') ||
      'Want to join our team? Click the **Apply** button below to answer the application questions in your DMs.';

    const panelEmbed = new EmbedBuilder()
      .setTitle(customTitle)
      .setDescription(customDescription)
      .setColor(0x5865F2)
      .setFooter({ text: interaction.guild.name });

    const panelRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('open_application_panel')
        .setLabel('Apply')
        .setStyle(ButtonStyle.Primary)
    );

    await interaction.channel.send({ embeds: [panelEmbed], components: [panelRow] });
    await interaction.reply({ content: 'Application panel posted!', ephemeral: true });
  }

  // Handle Apply panel button
  if (interaction.isButton() && interaction.customId === 'open_application_panel') {
    if (!interaction.guild) {
      return interaction.reply({ content: 'Please use this button inside a server.', ephemeral: true });
    }

    if (activeSessions.has(interaction.user.id)) {
      return interaction.reply({ content: 'You already have an active application in your DMs!', ephemeral: true });
    }

    const { data: form, error } = await supabase
      .from('forms')
      .select('*')
      .eq('guild_id', interaction.guild.id)
      .single();

    if (error || !form || !form.questions || form.questions.length === 0) {
      return interaction.reply({
        content: 'Applications are not configured for this server yet. Please contact an administrator.',
        ephemeral: true
      });
    }

    await interaction.reply({ content: 'Check your DMs to start your application!', ephemeral: true });
    await startApplicationFlow(interaction.user, interaction.guild);
  }

  // Handle Accept / Deny buttons
  if (interaction.isButton() && (interaction.customId.startsWith('app_accept_') || interaction.customId.startsWith('app_deny_'))) {
    const isAccepted = interaction.customId.startsWith('app_accept_');
    const targetUserId = interaction.customId.split('_')[2];

    const updatedEmbed = EmbedBuilder.from(interaction.message.embeds[0])
      .setColor(isAccepted ? 0x57F287 : 0xED4245)
      .setFooter({ text: `${isAccepted ? 'Accepted' : 'Denied'} by ${interaction.user.tag}` });

    await interaction.update({ embeds: [updatedEmbed], components: [] });

    const applicant = await client.users.fetch(targetUserId).catch(() => null);
    if (applicant) {
      const statusMsg = isAccepted
        ? `Congratulations! Your application in **${interaction.guild.name}** has been **accepted**!`
        : `Thank you for applying in **${interaction.guild.name}**. Unfortunately, your application has been **denied**.`;
      await applicant.send(statusMsg).catch(() => {});
    }
  }
});

client.login(process.env.DISCORD_TOKEN);
