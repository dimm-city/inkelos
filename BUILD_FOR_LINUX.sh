cd "`dirname "$0"`"

# Uses: https://github.com/electron-userland/electron-packager
# To install it globally:
#
#     npm install electron-packager -g
#

# Clean
rm -rf Inkelos-linux-x64/
rm -rf ReleaseUpload

# Ensure it's correctly/fully installed first
( cd app && npm install )

# Linux
electron-packager app Inkelos --executable-name=inkelos --extra-resource=templates --platform=linux --arch=x64 --icon=resources/Icon.icns --extend-info=resources/Info.plist --prune --asar.unpackDir="main-process/ink" --ignore="inklecate_mac"

# Create a zip files ready for upload on Windows/Linux
mkdir -p ReleaseUpload
zip -r ReleaseUpload/Inkelos_linux.zip Inkelos-linux-x64

#Prepare AppImage build structure
mkdir -p AppImage/opt/inkelos
mkdir -p AppImage/usr/share/pixmaps

cp resources/AppRun AppImage/
cp resources/city.dimm.inkelos.desktop AppImage/
cp resources/Icon1024.png AppImage/inkelos.png
cp resources/Icon1024.png AppImage/usr/share/pixmaps/inkelos.png
cp -r Inkelos-linux-x64/* AppImage/opt/inkelos/

#Build AppImage File ready for upload
ARCH=x86_64 ./build/appimagetool-x86_64.AppImage -n AppImage ReleaseUpload/Inkelos.AppImage
