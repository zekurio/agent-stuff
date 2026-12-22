{self}: {
  config,
  lib,
  pkgs,
  ...
}: let
  cfg = config.programs.agent-stuff;
  skills = lib.attrNames (lib.filterAttrs (_: type: type == "directory") (builtins.readDir ../skills));
  extensions = lib.attrNames (lib.filterAttrs (_: type: type == "directory") (builtins.readDir ../extensions));
  linkSkills = dir:
    lib.listToAttrs (map (name:
      lib.nameValuePair "${dir}/${name}" {
        source = "${cfg.package}/skills/${name}";
      })
    skills);
  linkExtensions = lib.listToAttrs (map (name:
    lib.nameValuePair ".pi/agent/extensions/${name}" {
      source = "${cfg.package}/extensions/${name}";
    })
  extensions);
in {
  options.programs.agent-stuff = {
    enable = lib.mkEnableOption "the agent-stuff skills";

    package = lib.mkOption {
      type = lib.types.package;
      default = self.packages.${pkgs.stdenv.hostPlatform.system}.default;
      defaultText = lib.literalExpression "inputs.agent-stuff.packages.${pkgs.stdenv.hostPlatform.system}.default";
      description = "The agent-stuff package to install.";
    };

    pi.enable = lib.mkEnableOption "the agent-stuff Pi extensions";
  };

  config = lib.mkMerge [
    (lib.mkIf cfg.enable {
      home.file =
        linkSkills ".agents/skills"
        // linkSkills ".gemini/config/skills";
    })

    (lib.mkIf cfg.pi.enable {
      # Jiti otherwise caches transformed extensions in the shared /tmp/jiti.
      # Immutable store sources do not need that cache, and concurrent first
      # launches can observe a stale or partially written transform there.
      home.sessionVariables.JITI_FS_CACHE = "false";

      home.file = linkExtensions;
    })
  ];
}
