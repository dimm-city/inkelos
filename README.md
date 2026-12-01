<img src="resources/inkelos.png" width="120" alt="Inkelos icon">

# Inkelos

**Inkelos** makes dreams playable: an Ink story editor with source and visual authoring, template previews, and web publishing. It is a fork of [Inky](https://github.com/inkle/inky), originally developed by inkle, and uses the same Ink language and compiler.

Maintained by Dimm City. The rebrand changes the app identity; existing `.ink` stories, project settings and web templates remain compatible. Inkelos uses its own application profile, without migrating Inky preferences.

![Inkelos source and visual editing](resources/screenshot-inkelos.png)

## Features

- **Play as you write**: The play pane remembers the choices that you made, so when Inkelos recompiles, it fast-forwards to the last point you were at in the flow.
- **Story Map**: Explore knots and stitches, edit properties and prose, and create or reconnect transitions visually. See the [Story Map guide](docs/story-map.md).
- **Syntax highlighting**
- **Ink completion**: Ctrl+Space suggests destinations after arrows, variables and functions in expressions, and vocabulary in prose. Suggestions include scoped parameters, local variables, qualified paths and callable signatures. The Auto-complete preference controls suggestions while typing.
- **As-you-type error highlighting**. Inkelos is constantly compiling, allowing you to fix errors early.
- **Issue browser**: Lists errors, warnings and TODOs in your **ink**,  and allows you to jump to the exact line number and file in the source.
- **Jump to definition**: Divert targets (like `-> theStreet`) are hyperlinked can be followed by alt-clicking.
- **Support multi-file projects**: - Inkelos automatically infers your story's structure from the `INCLUDE` lines, meaning that there's no need for an additional project file. To create a new include file, simply type `INCLUDE yourfile.ink` where you want to include it.
- **Export to JSON**: Although this isn't necessary if you're using the [ink-Unity-integration plugin](https://assetstore.unity.com/packages/tools/integration/ink-unity-integration-60055), Inkelos allows you to export to ink's compiled JSON format, which is especially useful in other ink runtime implementations, such as [inkjs](https://github.com/y-lohse/inkjs), for running **ink** on the web.
- **File watching**: Modern text editors, including Inkelos, watch for changes to files on disk, so that if you change them it reflects those changes. This is especially helpful if you keep your **ink** in source control.
- **Debug and Preview**: Switch the right pane between the debugger and your selected web template. Each keeps its own playthrough; web preview updates when you save.
- **Unsaved-work recovery**: Restore the last completed recovery snapshot after an interruption, including untitled stories and included files.
- **Story settings**: Set artwork, available voices and character-to-voice mappings for the whole story. See the [story settings guide](docs/story-settings.md). Configure a local speech provider and generate narration with the [narration guide](docs/narration.md).
- **Release channels and updates**: Choose Stable, Beta, or Alpha under **Help → Updates**. Download and restart prompts keep you in control. See the [update guide](docs/updates.md) for platform support and release builds.

## Web templates

Customize web exports with downloadable HTML/CSS templates, and preview them inside
Inkelos or in your browser with updates when saving. See the
[template catalog and guide](./templates/README.md) for available templates,
installation, usage and authoring instructions.

## Saving and recovery

The file status shows unsaved edits, saving, failures and disk conflicts. If another
program changes a file with unsaved edits, choose **Keep my edits**, then save when
ready, or **Discard edits and reload** to use the disk copy. A failed save leaves
your edits available. Each file is saved independently; a project save is not an
all-or-nothing transaction.

Inkelos keeps debounced recovery snapshots in its user-data directory. After an
interruption, reopen the story and choose **Restore** or **Discard recovery**;
untitled stories are offered in a new window. Restoring fills unsaved editor buffers
and does not write source files. Recovery covers the last completed snapshot;
normal saves remain necessary. Snapshots are plaintext. Saving or discarding current
edits clears their checkpoint; an offered recovery stays available until you decide
whether to restore or discard it.

## Project status

Inky has been used extensively on multiple projects by different developers. Nevertheless, it isn't as robust or feature complete as many other text editors you may have used, since it's specialist software made by game developers in their spare time.

The informal [TODO.md](TODO.md) lists some missing features and known issues. If you want to discuss one, or request a new fix or feature, please [create a github issue](https://github.com/dimm-city/inkelos/issues).

To keep up to date with the latest news about ink [sign up for the mailing list](http://www.inklestudios.com/ink#signup).

## Download

### Mac, Windows and Linux

[Download the latest release](https://github.com/dimm-city/inkelos/releases/latest)

## Project settings file

**Warning: For the technically inclined - you need to understand what a JSON file is to do the following!**

To customise Inkelos settings for your specific ink project, create a JSON file with the same name as your main ink file, except with a `.settings.json` extension. For example, if your main ink file is called `my_great_story.ink`, then name your JSON file `my_great_story.settings.json`.

Web export preferences are saved automatically in this same file; see the
[web template guide](templates/README.md#project-preferences).

Here is an example settings file:

    {
        "customInkSnippets": [
            {
                "name": "Heaven's Vault",
                "submenu": [
                    {
                        "name": "Camera",
                        "ink": ">>> CAMERA: Wide shot"
                    },
                    {
                        "separator": true
                    },
                    {
                        "name": "Walk",
                        "ink": ">>> WALK: TheInscription"
                    },
                    {
                        "name": "More snippets",
                        "submenu": [
                            {
                                "name": "A snippet in a submenu",
                                "ink": "This snippet of ink came from a submenu."
                            },
                        ]
                    }
                ]
            }
        ],

        "instructionPrefix": ">>>"
    }

* `customInkSnippets` - this array allows your to add your own project-specific ink snippets to the Ink menu. There are three types of item you can add to the array:
    * **An ink snippet**: Requires `name` for the name of the menu item and `ink` for the snippet of ink it will insert into the editor.
    * **A separator**: Use `{"separator": true}` to add a horizonal line separator into the menu at this point.
    * **A sub-menu**: To nest more snippets into a sub-menu, use `name` for the sub-menu name, and then `submenu` with another array in the same format.


* `instructionPrefix` - A common convention is to use a particular text format in ink to instruct the game to perform certain actions rather than presenting the text verbatim to players.

    For example, the upstream Inky documentation uses `>>> CAMERA: BigSwoop` in ink. The `>>>` isn't directly built into ink, and this entire text is simply passed through as plain text. Custom game code can interpret it as an action that takes place in-game. To help support this within Inkelos, you can define an *instructionPrefix*, if you have a particular consistent way of writing these actions.
    
    When Inkelos sees this, it will highlight the line of text both in the editor and player views, so that you can clearly see that it's not part of the game text itself.


## Implementation details

Inkelos is built using:

* [Electron](http://electron.atom.io/), a framework by GitHub to build cross-platform Desktop app using HTML, CSS and JavaScript.
* [CodeMirror 6](https://codemirror.net/), the code editor used for Ink source and expression watches.
* [Photon](http://photonkit.com/), for some of the components. However, the dependency could probably be removed, since its only used for small portions of the CSS.

Inkelos includes a copy of **inklecate**, the command line **ink** compiler.

## Help develop Inkelos!

See [Maintaining the fork](ARCHITECTURE.md) for component ownership, CSS conventions
and regression-testing guidance. See [Code-quality gates](docs/code-quality.md)
for ESLint, FTA and the legacy-debt ratchets.

Take a look at the [issues page](https://github.com/dimm-city/inkelos/issues) for an issue with a "help wanted" label. We try to provide some basic instructions on how to get started with the development of the feature whenever we add the label.

To develop or build the project, install Node.js 24 and Git LFS. The Ink compiler binaries
are included through LFS; a Mono installation is not required.

```sh
git lfs install
git lfs pull
cd app
npm ci
node node_modules/electron/install.js
npm start
```

The explicit Electron install also works when the package manager skips dependency install scripts.
The app's postinstall step generates the bundled documentation.

Run the regression checks from `app`:

```sh
npm test
npx playwright-core install chromium
npm run test:e2e
```

On headless Linux, install the browser's system dependencies with
`npx playwright-core install --with-deps chromium` and run the UI checks with
`xvfb-run -a npm run test:e2e`. `CHROMIUM_PATH` can instead select an existing Chrome/Chromium
executable. The tests use temporary projects and profiles; they do not alter an installed Inkelos.
`INKY_TEST_ARTIFACTS` selects a folder for failure screenshots.

Build the current platform using `npm run build-package -- linux`, `-- win64`, or `-- mac`
(macOS builds require macOS). To test a packaged app, set `INKY_EXECUTABLE` to its executable
and run `npm run test:e2e` again. Linux packages keep their native compilers outside the ASAR;
templates are included as a separate resource on every platform.

Electron 44 and later support 64-bit platforms only; Windows 32-bit packaging is refused before
any files are cleaned or downloaded. macOS 13 or later and Windows 10 or later are required;
Linux distributions must still be supported by Chromium and their distributor. See Electron's
[platform support](https://github.com/electron/electron#platform-support) and
[platform changes](https://www.electronjs.org/docs/latest/breaking-changes#breaking-api-changes-440)
for the runtime's current requirements. The CI workflow checks unit tests, development-app
workflows and packaged-app workflows on Linux, macOS and Windows. Local verification on one
platform does not establish results on the others.

### Translation

Translation files are located under `app/main-process/i18n/`.  
If a particular locale file is missing (or if it's missing some keys), you can generate it with the following command: `cd app && npm run generate-locale -- <locale> ./main-process/i18n/`.

## License

Inkelos is distributed under the MIT license, retaining the upstream Inky copyright and license below. Ink is developed by inkle and has its own MIT-licensed distribution.

### The MIT License (MIT)
Copyright (c) 2016 inkle Ltd.

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

-

*Upstream Inky is named after a black cat based in Cambridge, UK. Inkelos combines Ink with Ikelos, a figure associated with dreams.*
