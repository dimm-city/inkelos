// Copies the Dimm City core (tokens.css, fonts.css, focus.css and fonts/) from @dimm-city/ui into the
// Dimm City web template, which links them. The copies are not committed: see .gitignore.
const fs = require('fs');
const path = require('path');

const core = path.dirname(require.resolve('@dimm-city/ui/tokens.css', { paths: [path.join(__dirname, '../app')] }));
const template = path.join(__dirname, '../templates/dimm-city');

for (const file of ['tokens.css', 'fonts.css', 'focus.css']) fs.copyFileSync(path.join(core, file), path.join(template, file));
fs.rmSync(path.join(template, 'fonts'), { recursive: true, force: true });
fs.cpSync(path.join(core, 'fonts'), path.join(template, 'fonts'), { recursive: true });
