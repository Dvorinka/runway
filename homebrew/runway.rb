# Homebrew formula for the `runway` CLI. Publish to a tap repo
# (Dvorinka/homebrew-tap) at release time; the sha256 values are the
# digests of the matching v{version} GitHub release tarballs (the release
# workflow verifies the versions stay in sync).
class Runway < Formula
  desc "Runway — self-hosted deployment platform CLI"
  homepage "https://github.com/Dvorinka/runway"
  version "1.3.1"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/Dvorinka/runway/releases/download/v#{version}/runway-darwin-arm64.tar.gz"
      sha256 "1239cb6d6bae2a19ea06a1e8b1f90f0019b8379c5d3199ce5e8f3cdc4d8f1390"
    end
    on_intel do
      url "https://github.com/Dvorinka/runway/releases/download/v#{version}/runway-darwin-x64.tar.gz"
      sha256 "eabc74ff6624eb54d830c102c7286c3d43a88f70bc8983856bd73d0caf96f705"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/Dvorinka/runway/releases/download/v#{version}/runway-linux-arm64.tar.gz"
      sha256 "1f3876aac3e1622a7fa00f3278e3e5757854e799dda391980cf0b2f412103958"
    end
    on_intel do
      url "https://github.com/Dvorinka/runway/releases/download/v#{version}/runway-linux-x64.tar.gz"
      sha256 "66c1d6b9c838f0a939ec0a11f4d7c8de11db1e09bf565bf0aa8dfc6dd4e1441f"
    end
  end

  def install
    bin.install "runway"
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/runway --version")
  end
end
