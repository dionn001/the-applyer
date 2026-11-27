const express = require('express');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

function normalizeFormName(name) {
  return (name || 'social-media')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-_]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'social-media';
}

// Fetch text/announcement channels for a guild via Discord API
app.get('/api/channels/:guildId', async (req, res) => {
  const guildId = req.params.guildId.trim();
  if (!guildId) {
    return res.status(400).json({ error: 'Guild ID is required.' });
  }

  if (!process.env.DISCORD_TOKEN) {
    return res.status(500).json({ error: 'DISCORD_TOKEN is not configured on the website service.' });
  }

  try {
    const response = await fetch(`https://discord.com/api/v10/guilds/${encodeURIComponent(guildId)}/channels`, {
      headers: {
        Authorization: `Bot ${process.env.DISCORD_TOKEN}`
      }
    });

    if (!response.ok) {
      const errText = await response.text();
      return res.status(response.status).json({
        error: `Could not fetch channels from Discord (${response.status}). Make sure the bot is in the server. ${errText}`
      });
    }

    const channels = await response.json();
    // 0 = GUILD_TEXT, 5 = GUILD_ANNOUNCEMENT
    const textChannels = channels
      .filter((ch) => ch.type === 0 || ch.type === 5)
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
      .map((ch) => ({
        id: ch.id,
        name: ch.name
      }));

    res.json({ channels: textChannels });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Fetch existing form config for a guild and form name
app.get('/api/form/:guildId/:formName', async (req, res) => {
  const formName = normalizeFormName(req.params.formName);

  const { data, error } = await supabase
    .from('forms')
    .select('*')
    .eq('guild_id', req.params.guildId)
    .eq('form_name', formName)
    .single();

  if (error || !data) {
    return res.json({
      form_name: formName,
      panel_channel_id: '',
      log_channel_id: '',
      questions: ['']
    });
  }
  res.json(data);
});

// Save form config to Supabase
app.post('/api/form', async (req, res) => {
  const { password, guild_id, form_name, panel_channel_id, log_channel_id, questions } = req.body;

  if (password !== process.env.ADMIN_PASSWORD) {
    return res.status(401).json({ error: 'Invalid admin password!' });
  }

  const cleanFormName = normalizeFormName(form_name);

  if (!guild_id || !log_channel_id || !Array.isArray(questions) || questions.length === 0) {
    return res.status(400).json({ error: 'Please fill in all required fields and at least one question.' });
  }

  const cleanQuestions = questions.map((q) => q.trim()).filter((q) => q.length > 0);
  if (cleanQuestions.length === 0) {
    return res.status(400).json({ error: 'Please add at least one non-empty question.' });
  }

  const rowPayload = {
    guild_id: guild_id.trim(),
    form_name: cleanFormName,
    log_channel_id: log_channel_id.trim(),
    questions: cleanQuestions
  };

  if (panel_channel_id && panel_channel_id.trim()) {
    rowPayload.panel_channel_id = panel_channel_id.trim();
  }

  const { error } = await supabase
    .from('forms')
    .upsert(rowPayload, { onConflict: 'guild_id,form_name' });

  if (error) {
    return res.status(500).json({ error: error.message });
  }

  res.json({ success: true, form_name: cleanFormName });
});

app.listen(process.env.PORT || 3000, () => {
  console.log('Dashboard server is running');
});
