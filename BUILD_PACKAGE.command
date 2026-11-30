cd "`dirname "$0"`"

cd app
npm install
npm run build-package -- -zip mac win64 linux
