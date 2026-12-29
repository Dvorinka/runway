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
      sha256 "4c681e962c9e8d4233ef3e5639966df6af9ba7fdc7fc01aad8e9f95240957376"
    end
    on_intel do
      url "https://github.com/Dvorinka/runway/releases/download/v#{version}/runway-darwin-x64.tar.gz"
      sha256 "18db8982bbf0e93413f535e8ca7ba2eb33bc53dd3d26e0bd7f321dedf7715c9e"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/Dvorinka/runway/releases/download/v#{version}/runway-linux-arm64.tar.gz"
      sha256 "50575f1d33c3162bfd054d32ec6974226e7ea73f2cc640ca0b13db0a0dac0552"
    end
    on_intel do
      url "https://github.com/Dvorinka/runway/releases/download/v#{version}/runway-linux-x64.tar.gz"
      sha256 "57da86e37bc6361cd8743b8787696e8177e7cbea6c09b56d31df05a93cc54a90"
    end
  end

  def install
    bin.install "runway"
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/runway --version")
  end
end
