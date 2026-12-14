/**
 * Glue between the Life OS bot core (core.js) and the modules.
 * core.js calls lifeCommand() from onText and onSleepTap() from onTap;
 * askSleep() runs from runSchedule().
 */

// Bot command -> reply text, or null if the command is not a Life OS one.
function lifeCommand(cmd, text) {
  const arg = text.replace(/^\S+\s*/, '');
  switch (cmd) {
    case '/sleep':  return logSleep(arg, 'bot');
    case '/lift':   return logLift(arg);
    case '/run':    return logRun(arg);
    case '/med':    return logMed(arg);
    case '/weight': return logWeight(arg);
    case '/ask':    typing(); return askAnalyst(arg);
    case '/debrief': typing(); return weeklyDebrief();
    default:        return null;
  }
}

// Same parsers and writers as the bot, keyed by type: the web Log forms send the same text.
// A function, not a table built at load: the module files may load after this one.
function logByType(type, text) {
  switch (type) {
    case 'sleep':  return logSleep(text, 'web');
    case 'lift':   return logLift(text);
    case 'run':    return logRun(text);
    case 'med':    return logMed(text);
    case 'weight': return logWeight(text);
    default:       return null;
  }
}

// Called by setup() in core.js. Reuses SHEET_ID if set (e.g. copied from an older project).
// Creates the spreadsheet and tabs if needed, writes default settings,
// and creates API_SECRET if missing (read it in Project Settings → Script properties).
function setupLifeOS() {
  Object.keys(SCHEMA).forEach(tab);
  const have = readRows('Settings').map(r => r.key);
  Object.keys(SETTINGS_DEFAULT).forEach(k => { if (have.indexOf(k) < 0) setSetting(k, SETTINGS_DEFAULT[k]); });
  if (!prop('API_SECRET')) {
    setProp('API_SECRET', Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''));
    console.log('API_SECRET created. Copy it from Project Settings → Script properties (it is not printed here).');
  }
  console.log('Spreadsheet: ' + ss().getUrl());
  console.log('Tabs: ' + Object.keys(SCHEMA).join(', '));
}
