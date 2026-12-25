const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const pool = require("../config/database");

const progressStore = {};
const downloadStore = {};
const downloadOwners = {};
const downloadStatus = {};
const downloadMetadata = {};

const ytDlpPath =
  process.platform === "win32"
    ? path.join(__dirname, "../../../yt-dlp.exe")
    : "yt-dlp";

const download = async (url, type, userId, reservation) => {
  if (!reservation || !reservation.historyId) {
    throw new Error("Download reservation is required");
  }

  const { historyId, reservedBytes, maxFileSizeBytes } = reservation;

  const downloadsDir = path.join(__dirname, "../downloads");

  if (!fs.existsSync(downloadsDir)) {
    fs.mkdirSync(downloadsDir, { recursive: true });
  }

  const fileName = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

  progressStore[fileName] = 0;
  downloadStatus[fileName] = "downloading";
  downloadOwners[fileName] = userId;

  const outputTemplate = path.join(downloadsDir, `${fileName}.%(ext)s`);

  let args;

  if (type === "audio") {
    args = [
      "-f",
      "ba",
      "-x",
      "--audio-format",
      "mp3",
      "--newline",
      "--progress",
      "--progress-template",
      "download:%(progress._percent_str)s",
      "--write-info-json",
      "-o",
      outputTemplate,
      url,
    ];
  } else if (type === "video") {
    args = [
      "-f",
      "bv*+ba/b",
      "--merge-output-format",
      "mp4",
      "--newline",
      "--progress",
      "--progress-template",
      "download:%(progress._percent_str)s",
      "--write-info-json",
      "-o",
      outputTemplate,
      url,
    ];
  } else {
    throw new Error("Invalid download type");
  }

  let child;
  let finalized = false;

  const markFailed = async (error) => {
    if (finalized) return;
    finalized = true;

    console.error("Download failed:", error);

    downloadStatus[fileName] = "failed";
    progressStore[fileName] = 0;

    await pool
      .execute(
        `UPDATE download_history
       SET status = 'failed',
           reserved_bytes = 0
       WHERE download_id = ?
         AND user_id = ?
         AND status = 'pending'`,
        [historyId, userId],
      )
      .catch(console.error);
  };

  try {
    child = spawn(ytDlpPath, args);

    child.stderr.on("data", (data) => {
      console.log("STDERR:", data.toString());
    });

    child.stdout.on("data", (data) => {
      const output = data.toString();
      const match = output.match(/(\d+(?:\.\d+)?)%/);

      if (match) {
        progressStore[fileName] = Math.min(100, parseFloat(match[1]));
      }
    });

    child.on("error", (error) => {
      markFailed(error);
    });

    child.on("close", async (code) => {
      if (finalized) return;

      if (code !== 0) {
        await markFailed(new Error(`yt-dlp exited with code ${code}`));
        return;
      }

      try {
        const files = fs.readdirSync(downloadsDir);

        const downloadedFile = files.find(
          (file) =>
            file.startsWith(fileName + ".") && !file.endsWith(".info.json"),
        );

        if (!downloadedFile) {
          throw new Error("Downloaded file could not be found");
        }

        const filePath = path.join(downloadsDir, downloadedFile);
        const stats = fs.statSync(filePath);

        // Reject files that exceed the plan's maximum file size.
        if (stats.size > Number(maxFileSizeBytes)) {
          fs.unlinkSync(filePath);
          throw new Error(
            "Downloaded file exceeds your plan's file-size limit",
          );
        }

        // Reject files that exceed the reserved quota.
        // This prevents an inaccurate estimate from bypassing the allowance.
        if (stats.size > Number(reservedBytes)) {
          fs.unlinkSync(filePath);
          throw new Error(
            "Actual file size exceeded the reserved data allowance",
          );
        }

        const infoJsonPath = path.join(downloadsDir, `${fileName}.info.json`);

        let metadata = {
          title: "Downloaded media",
          artist: "Unknown artist",
          thumbnail: null,
          type,
        };

        if (fs.existsSync(infoJsonPath)) {
          try {
            const info = JSON.parse(fs.readFileSync(infoJsonPath, "utf8"));

            metadata = {
              title: info.title || "Unknown title",
              artist:
                info.artist ||
                info.creator ||
                info.uploader ||
                "Unknown artist",
              thumbnail: info.thumbnail || null,
              type,
            };
          } finally {
            fs.unlinkSync(infoJsonPath);
          }
        }

        // Replace the reservation with the actual file size.
        const [result] = await pool.execute(
          `UPDATE download_history
           SET status = 'completed',
               file_size_bytes = ?,
               reserved_bytes = 0,
               title = ?,
               artist = ?,
               thumbnail = ?,
               completed_at = NOW()
           WHERE download_id = ?
             AND user_id = ?
             AND status = 'pending'`,
          [
            stats.size,
            metadata.title,
            metadata.artist,
            metadata.thumbnail,
            historyId,
            userId,
          ],
        );

        if (result.affectedRows !== 1) {
          throw new Error("Download history reservation was not available");
        }

        finalized = true;

        downloadMetadata[fileName] = metadata;
        downloadStore[fileName] = downloadedFile;
        downloadStatus[fileName] = "completed";
        progressStore[fileName] = 100;

        console.log("DOWNLOAD COMPLETED:", downloadedFile);
      } catch (error) {
        // Remove any downloaded media if completion could not be recorded.
        const files = fs.readdirSync(downloadsDir);

        for (const file of files) {
          if (file.startsWith(fileName + ".")) {
            fs.unlinkSync(path.join(downloadsDir, file));
          }
        }

        await markFailed(error);
      }
    });
  } catch (error) {
    await markFailed(error);
    throw error;
  }

  return {
    downloadId: fileName,
  };
};

module.exports = {
  download,
  progressStore,
  downloadStore,
  downloadOwners,
  downloadStatus,
  downloadMetadata,
};
