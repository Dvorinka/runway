# Homebrew formula for the `runway` CLI. Publish to a tap repo
# (Dvorinka/homebrew-tap) at release time; the sha256 values are the
# digests of the matching v{version} GitHub release tarballs (the release
# workflow verifies the versions stay in sync).
class Runway < Formula
  desc "Runway — self-hosted deployment platform CLI"
  homepage "https://github.com/Dvorinka/runway"
  version "1.3.0"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/Dvorinka/runway/releases/download/v#{version}/runway-darwin-arm64.tar.gz"
      sha256 "9333f78f235414d0483b31bb41eec45185ac46b08631efb8328be2f819090111"
    end
    on_intel do
      url "https://github.com/Dvorinka/runway/releases/download/v#{version}/runway-darwin-x64.tar.gz"
      sha256 "fd48bb770c2e9c49425bf03beb4b67434a53ed4ade9098d8f8c0512e98ad76f1"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/Dvorinka/runway/releases/download/v#{version}/runway-linux-arm64.tar.gz"
      sha256 "ef1e99a675532b8e6ffa8c3e5c4bd1e0f85a1a78fd7d1ca6cdab52da8aacd5ac"
    end
    on_intel do
      url "https://github.com/Dvorinka/runway/releases/download/v#{version}/runway-linux-x64.tar.gz"
      sha256 "149b19020cce7b2527d01b4c1136b1181330bd8646801ea1e87a4cf5fddd5772"
    end
  end

  def install
    bin.install "runway"
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/runway --version")
  end
end
