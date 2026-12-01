// Publication replaces bindings in a batch. A reader can briefly see ENOENT
// between the backup and replacement; malformed JSON and other errors still fail.
function waitForStoryRecording(page, folder, id, text) {
    return page.waitForFunction(({ folder, id, text }) => {
        try { return JSON.parse(require('fs').readFileSync(folder + '/story-assets.json', 'utf8')).audio?.[id]?.text === text; }
        catch (error) { if (error.code === 'ENOENT') return false; throw error; }
    }, { folder, id, text });
}
module.exports = { waitForStoryRecording };
