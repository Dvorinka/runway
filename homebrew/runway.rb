# Homebrew formula for the `runway` CLI. Publish to a tap repo
# (Dvorinka/homebrew-tap) at release time; the sha256 values are the
# digests of the matching v{version} GitHub release tarballs (the release
# workflow verifies the versions stay in sync).
class Runway < Formula
  desc "Runway — self-hosted deployment platform CLI"
  homepage "https://github.com/Dvorinka/runway"
  version "1.3.3"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/Dvorinka/runway/releases/download/v#{version}/runway-darwin-arm64.tar.gz"
      sha256 "923d68f5c3cdf1a34a3fd2b35b7070e6078c7cea9cb604738da119e0af86e367"
    end
    on_intel do
      url "https://github.com/Dvorinka/runway/releases/download/v#{version}/runway-darwin-x64.tar.gz"
      sha256 "f103496065f5b22b2639548e75d61f69d6f3822df3969e3b7ff3ee1f53c9a016"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/Dvorinka/runway/releases/download/v#{version}/runway-linux-arm64.tar.gz"
      sha256 "382244d21bb9e42179dcc54ca01598ad0cbe9342ffc37addbdee13e7c20beb12"
    end
    on_intel do
      url "https://github.com/Dvorinka/runway/releases/download/v#{version}/runway-linux-x64.tar.gz"
      sha256 "9b425ddce40df110a6d08877f3b968b95a52c1c5428154aea80dbdf841e0ea3b"
    end
  end

  def install
    bin.install "runway"
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/runway --version")
  end
end
