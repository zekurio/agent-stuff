{self}: {
  config,
  lib,
  pkgs,
  ...
}: let
  cfg = config.programs.agent-stuff;
  skills = lib.attrNames (lib.filterAttrs (_: type: type == "directory") (builtins.readDir ../skills));
  linkSkills = dir:
    lib.listToAttrs (map (name:
      lib.nameValuePair "${dir}/${name}" {
        source = "${cfg.package}/skills/${name}";
      })
    skills);
in {
  imports = [
    (lib.mkRemovedOptionModule ["programs" "agent-stuff" "pi" "enable"] ''
      agent-stuff no longer ships Pi extensions.
    '')
  ];

  options.programs.agent-stuff = {
    enable = lib.mkEnableOption "the agent-stuff skills";

    package = lib.mkOption {
      type = lib.types.package;
      default = self.packages.${pkgs.stdenv.hostPlatform.system}.default;
      defaultText = lib.literalExpression "inputs.agent-stuff.packages.${pkgs.stdenv.hostPlatform.system}.default";
      description = "The agent-stuff package to install.";
    };
  };

  config = lib.mkIf cfg.enable {
    home.file =
      linkSkills ".agents/skills"
      // linkSkills ".gemini/config/skills";
  };
}
