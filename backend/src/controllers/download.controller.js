const path = require("path");
const { spawn } = require("child_process");

const pool = require("../config/database");
const { reserveDownload } = require("../services/quota.service");

const {
  download,
  progressStore,
  downloadStore,
  downloadOwners,
  downloadStatus,
  downloadMetadata,
} = require("../services/downloader.service");

const ytDlpPath =
  process.platform === "win32"
    ? path.join(__dirname, "../../../yt-dlp.exe")
    : "yt-dlp";

// Extract media information before reserving quota.
const estimateMediaSize = (url) => {
  return new Promise((resolve, reject) => {
    const child = spawn(ytDlpPath, [
      "--skip-download",
      "--dump-single-json",
      "--no-warnings",
      url,
    ]);

    let stdout = "";
    let stderr = "";
    let settled = false;

    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill();
        reject(new Error("Media information request timed out"));
      }
    }, 60000);

    child.stdout.on("data", (data) => {
      stdout += data.toString();

      if (stdout.length > 5 * 1024 * 1024) {
        child.kill();
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(new Error("Media information response too large"));
        }
      }
    });

    child.stderr.on("data", (data) => {
      stderr += data.toString();
    });

    child.on("error", (error) => {
      if (settled) return;

      settled = true;
      clearTimeout(timeout);
      reject(error);
    });

    child.on("close", (code) => {
      if (settled) return;

      settled = true;
      clearTimeout(timeout);

      if (code !== 0) {
        return reject(
          new Error(stderr || "Unable to retrieve media information"),
        );
      }

      try {
        const info = JSON.parse(stdout);

        let estimatedBytes = info.filesize || info.filesize_approx;

        if (!estimatedBytes && Array.isArray(info.requested_formats)) {
          estimatedBytes = info.requested_formats.reduce(
            (total, format) =>
              total + Number(format.filesize || format.filesize_approx || 0),
            0,
          );
        }

        if (
          !Number.isSafeInteger(Number(estimatedBytes)) ||
          Number(estimatedBytes) <= 0
        ) {
          throw new Error("Unable to estimate media size. Try another video.");
        }

        resolve(Number(estimatedBytes));
      } catch (error) {
        reject(error);
      }
    });
  });
};

// Start a new download.
const downloadController = async (req, res) => {
  const { url, type } = req.body;

  if (!url) {
    return res.status(400).json({
      error: "YouTube URL is required",
    });
  }

  if (type !== "audio" && type !== "video") {
    return res.status(400).json({
      error: "Type must be audio or video",
    });
  }

  let reservation;

  try {
    const parsedUrl = new URL(url);

    const allowedHosts = [
      "youtube.com",
      "www.youtube.com",
      "m.youtube.com",
      "youtu.be",
      "www.youtu.be",
    ];

    if (
      parsedUrl.protocol !== "https:" ||
      parsedUrl.username ||
      parsedUrl.password ||
      !allowedHosts.includes(parsedUrl.hostname.toLowerCase())
    ) {
      return res.status(400).json({
        error: "Only valid HTTPS YouTube URLs are supported",
      });
    }

    // Get an estimated file size before reserving quota.
    const estimatedBytes = await estimateMediaSize(url);

    // Reserve quota before starting yt-dlp.
    reservation = await reserveDownload(req.user.user_id, estimatedBytes, type);

    // Pass the existing history ID to prevent duplicate history rows.
    const result = await download(
      url,
      type,
      req.user.user_id,
      reservation.historyId,
    );

    downloadOwners[result.downloadId] = req.user.user_id;

    return res.status(202).json({
      message: "Download started",
      downloadId: result.downloadId,
    });
  } catch (error) {
    console.error("Download controller error:", error);

    // Release the reservation if the download could not start.
    if (reservation) {
      await pool
        .execute(
          `UPDATE download_history
         SET status = 'failed',
             reserved_bytes = 0
         WHERE download_id = ?
           AND status = 'pending'`,
          [reservation.historyId],
        )
        .catch(console.error);
    }

    return res.status(error.statusCode || 500).json({
      error: error.statusCode ? error.message : "Download could not be started",
    });
  }
};

// Get download progress.
const getProgress = (req, res) => {
  const { downloadId } = req.params;

  if (downloadOwners[downloadId] === undefined) {
    return res.status(404).json({
      error: "Download not found",
    });
  }

  if (downloadOwners[downloadId] !== req.user.user_id) {
    return res.status(403).json({
      error: "Not authorized to access this download",
    });
  }

  const progress = progressStore[downloadId];

  if (progress === undefined) {
    return res.status(404).json({
      error: "Download progress not found",
    });
  }

  return res.json({
    downloadId,
    progress,
  });
};

// Get download status.
const getStatus = (req, res) => {
  const { downloadId } = req.params;

  if (downloadOwners[downloadId] === undefined) {
    return res.status(404).json({
      error: "Download not found",
    });
  }

  if (downloadOwners[downloadId] !== req.user.user_id) {
    return res.status(403).json({
      error: "Not authorized to access this download",
    });
  }

  const status = downloadStatus[downloadId];

  if (status === undefined) {
    return res.status(404).json({
      error: "Download status not found",
    });
  }

  return res.json({
    downloadId,
    status,
  });
};

// Get completed download metadata.
const getMetadata = (req, res) => {
  const { downloadId } = req.params;

  if (downloadOwners[downloadId] === undefined) {
    return res.status(404).json({
      error: "Download not found",
    });
  }

  if (downloadOwners[downloadId] !== req.user.user_id) {
    return res.status(403).json({
      error: "Not authorized to access this download",
    });
  }

  if (downloadStatus[downloadId] !== "completed") {
    return res.status(409).json({
      error: "Download is not completed yet",
    });
  }

  const metadata = downloadMetadata[downloadId];

  if (!metadata) {
    return res.status(404).json({
      error: "Metadata not available",
    });
  }

  return res.json({
    downloadId,
    metadata,
  });
};

// Deliver a completed file.
const getDownload = (req, res) => {
  const { downloadId } = req.params;

  if (downloadOwners[downloadId] === undefined) {
    return res.status(404).json({
      error: "Download not found",
    });
  }

  if (downloadOwners[downloadId] !== req.user.user_id) {
    return res.status(403).json({
      error: "Not authorized to access this download",
    });
  }

  const file = downloadStore[downloadId];

  if (!file) {
    return res.status(404).json({
      error: "Download not completed",
    });
  }

  const downloadsDir = path.resolve(__dirname, "../downloads");
  const filePath = path.resolve(downloadsDir, file);

  if (!filePath.startsWith(downloadsDir + path.sep)) {
    return res.status(400).json({
      error: "Invalid download file path",
    });
  }

  return res.download(filePath, (error) => {
    if (error && !res.headersSent) {
      console.error("File delivery error:", error);

      return res.status(500).json({
        error: "Unable to deliver download file",
      });
    }
  });
};

module.exports = {
  download: downloadController,
  getProgress,
  getDownload,
  getStatus,
  getMetadata,
  downloadMetadata,
};
