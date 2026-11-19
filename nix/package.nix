{
  stdenvNoCC,
  lib,
}:
stdenvNoCC.mkDerivation {
  pname = "agent-stuff";
  version = (lib.importJSON ../package.json).version;

  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [
      ../LICENSE
      ../skills
    ];
  };
  dontBuild = true;

  installPhase = ''
    runHook preInstall

    mkdir -p "$out"
    cp -r . "$out"

    runHook postInstall
  '';

  meta = {
    description = "Personal agent skills";
    homepage = "https://github.com/zekurio/agent-stuff";
    license = lib.licenses.mit;
    platforms = lib.platforms.unix;
  };
}
