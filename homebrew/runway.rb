# Homebrew formula for the `runway` CLI. Publish to a tap repo
# (Dvorinka/homebrew-tap) at release time; the sha256 values are the
# digests of the matching v{version} GitHub release tarballs (the release
# workflow verifies the versions stay in sync).
class Runway < Formula
  desc "Runway — self-hosted deployment platform CLI"
  homepage "https://github.com/Dvorinka/runway"
  version "1.2.4"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/Dvorinka/runway/releases/download/v#{version}/runway-darwin-arm64.tar.gz"
      sha256 "294dcb71bbae9407d29c8beda8d69dad54c96a7768e53d2e7e62f3f5253441cf"
    end
    on_intel do
      url "https://github.com/Dvorinka/runway/releases/download/v#{version}/runway-darwin-x64.tar.gz"
      sha256 "84f0aa80732151130d37e30ce1c74043b47524d3e49dd2ac4f09ea13e1f621cf"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/Dvorinka/runway/releases/download/v#{version}/runway-linux-arm64.tar.gz"
      sha256 "153494e9876d025393763ff167e10ba9771134aaf518a27a08bcea1bbdaa6791"
    end
    on_intel do
      url "https://github.com/Dvorinka/runway/releases/download/v#{version}/runway-linux-x64.tar.gz"
      sha256 "47e1cd5065e4309259d8eaeb52889de532f1984c9b5e22ab0a04b2d599bf74ab"
    end
  end

  def install
    bin.install "runway"
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/runway --version")
  end
end
