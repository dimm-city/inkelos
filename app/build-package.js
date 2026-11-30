const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const packager = require('@electron/packager');
const appPackage = require('./package.json');

const allPlatforms = ["mac", "win64", "linux"];

const args = process.argv.slice(2);

if (args.includes("win32")) {
    console.error("Windows 32-bit builds are not supported by Electron 44 or later. Use win64.");
    process.exit(1);
}

let shouldCodesign = false;
let shouldZip = false;

let platforms = args.filter(arg => {
    if (arg === "-codesign") {
        shouldCodesign = true;
        return false;
    }
    if (arg === "-zip") {
        shouldZip = true;
        return false;
    }
    if( !allPlatforms.includes(arg) ) {
        if( arg.startsWith("-") ) {
            console.error("Unrecognised command line argument: "+arg);
        } else {
            console.error(`Unrecognised platform: ${arg}. The available platforms are: ${allPlatforms}`);
        }
        process.exit(1);
    }
    return true;
});

platforms = platforms.length ? platforms : allPlatforms;


function runCommand(command) {
    return new Promise((resolve, reject) => {
        exec(command, (error, stdout, stderr) => {
            if (error) {
                console.error(`Error: ${error.message}`);
                reject(error);
                return;
            }
            if (stderr) {
                console.error(`Stderr: ${stderr}`);
                reject(stderr);
                return;
            }
            console.log(`Stdout: ${stdout}`);
            resolve(stdout);
        });
    });
}

// Clean
function deleteAtPath(relativePath) {
    let absPath = path.normalize(relativePath);
    if( fs.existsSync(absPath) ) {
        console.log("Cleaning "+absPath)
        fs.rmSync(absPath, { recursive: true, force: true });
    }
}

// Make DMG on Mac
async function makeDMG() {
    const appdmg = require('appdmg');
    return new Promise((resolve, reject) => {
        const ee = appdmg({ 
            source: path.normalize("../resources/appdmg.json"), 
            target: path.normalize("../ReleaseUpload/Inkelos.dmg")
        });
        
        ee.on('progress', function (info) {
            if( info.type == "step-begin" ) {
                console.log(`[${info.current}/${info.total}]: ${info.title}`)
            }
        });
        
        ee.on('finish', function () {
            console.log("Successfully created Inkelos.dmg");
            resolve();
        });
        
        ee.on('error', function (err) {
            console.error("Error when creating Inkelos.dmg:", err);
            reject(err);
        });
    });
}


async function createZip(sourceDir, targetZipPath) {
    sourceDir = path.resolve(sourceDir);
    targetZipPath = path.resolve(targetZipPath);

    if( process.platform == "darwin" || process.platform == "linux" ) {
        await runCommand(`cd ${sourceDir} && zip -r ${targetZipPath} . -x "*.DS_Store"`);
    }
    
    // Assume powershell is available on windows
    else if( process.platform == "win32") {
        await runCommand(`powershell Compress-Archive ${sourceDir} ${targetZipPath}`);
    }
}


async function buildPackageForPlatform(targetPlatform) {

    // Any other cases we need to check?
    if( process.platform != "darwin" && targetPlatform == "mac" ) {
        throw "Can only do mac builds on mac";
    }
    
    let outputAppDirPath;
    let finalZipOrDmgPath;
    if( targetPlatform == "mac" ) {
        outputAppDirPath = "../Inkelos-darwin-universal";
        finalZipOrDmgPath = "../ReleaseUpload/Inkelos_mac.dmg";
    }
    else if( targetPlatform == "win64" ) {
        outputAppDirPath = "../Inkelos-win32-x64";
        finalZipOrDmgPath = "../ReleaseUpload/Inkelos_windows_64.zip";
    }
    else if( targetPlatform == "linux" ) {
        outputAppDirPath = "../Inkelos-linux-x64";
        finalZipOrDmgPath = "../ReleaseUpload/Inkelos_linux.zip";
    } else {
        throw "Unexpected platform: "+targetPlatform;
    }

    // Clean
    deleteAtPath(outputAppDirPath);
    deleteAtPath(finalZipOrDmgPath);
    
    // Mac: Create icon from PNG
    if( targetPlatform == "mac" ) {
        runCommand("../resources/makeIcns.command");
    }
    
    let opts = {
        dir: '.', // Source directory (app directory)
        out: "..",
        name: appPackage.productName,
        executableName: appPackage.name,
        overwrite: true,
        extendInfo: '../resources/Info.plist',
        appBundleId: 'city.dimm.inkelos',
        prune: true,
        extraResource: path.resolve(__dirname, '../templates'),
        asar: {
            unpackDir: 'main-process/ink'
        }
    };

    if( targetPlatform == "mac" ) {
        opts.platform = "darwin";
        opts.arch = "universal";
        opts.icon = '../resources/Icon.icns';
        opts.ignore = ['inklecate_win.exe', 'build-package.js']

        // If just doing a quick local build, no need to do the
        // extremely length process of codesigning + notarising
        if( shouldCodesign ) {
            opts.osxSign = true;
            opts.osxNotarize = {
                keychainProfile: "inkelos"
            };
        }
    }
    else if( targetPlatform == "win64" ) {
        opts.platform = "win32";
        opts.arch = "x64";
        opts.icon = '../resources/Icon1024.png.ico';
        opts.win32metadata = {
            CompanyName: "Dimm City",
            FileDescription: appPackage.productName,
            OriginalFilename: appPackage.name + ".exe",
            InternalName: appPackage.name
        }
        opts.ignore = ['inklecate_mac', 'build-package.js']
    }
    else if( targetPlatform == "linux" ) {
        opts.platform = "linux";
        opts.arch = "x64";
        opts.ignore = ['inklecate_mac', 'build-package.js']
    }

    const appPaths = await packager(opts);
    

    // Only zip it up if requested, otherwise assume
    // we're doing a local build just to run locally
    if( shouldZip ) {

        // Create ReleaseUpload folder if necesscary
        let releaseFolderPath = path.normalize("../ReleaseUpload");
        if( !fs.existsSync(releaseFolderPath) ) {
            fs.mkdirSync(releaseFolderPath);
        }

        // Create .dmg on mac
        if( targetPlatform == "mac" ) {
            await makeDMG();
        }

        // Create .zip on other platforms
        else {
            await createZip(outputAppDirPath, finalZipOrDmgPath)
        }
    }

    // Delete temporary icon resource again on mac
    if( platforms.includes("mac") ) {
        deleteAtPath("../resources/Icon.icns")
    }
    
    console.log('Build completed successfully.');
}


(async function tryBuildPackages() {
    try {
        for(let i=0; i<platforms.length; i++) {
            await buildPackageForPlatform(platforms[i]);
        }
    } catch (error) {
        console.error('Package build failed: ', error);
        process.exitCode = 1;
    }
})()
