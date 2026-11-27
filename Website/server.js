const express = require('express');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

// Haal bestaande vragen op voor een server
app.get('/api/form/:guildId', async (req, res) => {
  const { data, error } = await supabase
    .from('forms')
    .select('*')
    .eq('guild_id', req.params.guildId)
    .single();

  if (error || !data) {
    return res.json({ log_channel_id: '', questions: [''] });
  }
  res.json(data);
});

// Sla vragen op in Supabase
app.post('/api/form', async (req, res) => {
  const { password, guild_id, log_channel_id, questions } = req.body;

  if (password !== process.env.ADMIN_PASSWORD) {
    return res.status(401).json({ error: 'Onjuist admin-wachtwoord!' });
  }

  if (!guild_id || !log_channel_id || !Array.isArray(questions) || questions.length === 0) {
    return res.status(400).json({ error: 'Vul alle velden en minstens één vraag in.' });
  }

  const cleanQuestions = questions.map((q) => q.trim()).filter((q) => q.length > 0);

  const { error } = await supabase
    .from('forms')
    .upsert({
      guild_id: guild_id.trim(),
      log_channel_id: log_channel_id.trim(),
      questions: cleanQuestions
    });

  if (error) {
    return res.status(500).json({ error: error.message });
  }

  res.json({ success: true });
});

app.listen(process.env.PORT || 3000, () => {
  console.log('Dashboard server is actief');
});
