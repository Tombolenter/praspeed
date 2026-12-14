
import SpeedTest from "https://cdn.jsdelivr.net/npm/@cloudflare/speedtest@1.17.0/+esm";

const $ = id => document.getElementById(id);

const el = {
    startButton: $("startButton"),
    startText: $("startText"),
    startIcon: $("startIcon"),
    speedValue: $("speedValue"),
    gaugeLabel: $("gaugeLabel"),
    gaugePhase: $("gaugePhase"),
    gaugeProgress: $("gaugeProgress"),
    downloadValue: $("downloadValue"),
    uploadValue: $("uploadValue"),
    pingValue: $("pingValue"),
    jitterValue: $("jitterValue"),
    downloadLatency: $("downloadLatency"),
    uploadLatency: $("uploadLatency"),
    networkType: $("networkType"),
    testStatus: $("testStatus"),
    progressFill: $("progressFill"),
    progressText: $("progressText"),
    progressPercent: $("progressPercent"),
    chartStatus: $("chartStatus"),
    chartEmpty: $("chartEmpty"),
    historyList: $("historyList"),
    toast: $("toast"),
    toastMessage: $("toastMessage"),
    serverName: $("serverName"),
    connectionStatus: $("connectionStatus"),
    testDuration: $("testDuration"),
    speedUnit: $("speedUnit"),
    speedUnitLabel: $("speedUnitLabel"),
    downloadUnitLabel: $("downloadUnitLabel"),
    uploadUnitLabel: $("uploadUnitLabel"),
    chartUnitLabel: $("chartUnitLabel")
};

const STORAGE_KEY = "speedtest_history_v1";
let selectedDuration = 10000;
let selectedUnit = "Mbps";
const DOWNLOAD_BYTES = 10000000;
const REQUEST_COUNT = 10000;

let activeEngine = null;
let activeResolve = null;
let running = false;
let cancelled = false;
let finished = false;
let currentSpeed = 0;
let liveDownloadMbps = 0;
let liveUploadMbps = 0;
let currentStage = "idle";
let downloadSamples = [];
let uploadSamples = [];
let toastTimeout;
let progressFrame;
let gaugeFrame;
let lastDownloadCount = 0;
let lastUploadCount = 0;

let finalResults = {
    download: 0,
    upload: 0,
    ping: null,
    jitter: null,
    downloadLatency: null,
    uploadLatency: null
};

const canvas = $("speedChart");
const ctx = canvas.getContext("2d");

const formatSpeed = value =>
    Number.isFinite(value) ? value.toFixed(2) : "—";

const formatLatency = value =>
    Number.isFinite(value) ? value.toFixed(1) : "—";

const toMbps = value => value / 1000000;

function convertSpeed(value) {
    if (selectedUnit === "KB/sec") return value * 125;
    if (selectedUnit === "MB/sec") return value / 8;
    if (selectedUnit === "GB/sec") return value / 8000;
    return value;
}

function unitDecimals() {
    return selectedUnit === "Mbps" ? 2 : 2;
}

function updateUnitLabels() {
    const label = selectedUnit;
    el.speedUnitLabel.textContent = label;
    el.downloadUnitLabel.textContent = label;
    el.uploadUnitLabel.textContent = label;
    el.chartUnitLabel.textContent = label;

    if (!running) {
        if (finished) {
            animateNumber(el.downloadValue, convertSpeed(finalResults.download), unitDecimals());
            animateNumber(el.uploadValue, convertSpeed(finalResults.upload), unitDecimals());
        }
    }
}

const numberTargets = new Map();
let numberFrame = null;
let numberFrameTime = 0;

function animateNumber(element, target, decimals = 2) {
    const end = Number.isFinite(target) ? Math.max(0, target) : 0;

    if (!numberTargets.has(element)) {
        const initial = Number(element.dataset.current);
        numberTargets.set(element, {
            current: Number.isFinite(initial) ? initial : 0,
            target: end,
            decimals
        });
    } else {
        const state = numberTargets.get(element);
        state.target = end;
        state.decimals = decimals;
    }

    if (numberFrame === null) {
        numberFrameTime = 0;
        numberFrame = requestAnimationFrame(updateAnimatedNumbers);
    }
}

function updateAnimatedNumbers(now) {
    const deltaTime = numberFrameTime
        ? Math.min(now - numberFrameTime, 50)
        : 16.67;

    numberFrameTime = now;
    let stillMoving = false;

    numberTargets.forEach((state, element) => {
        const difference = state.target - state.current;
        const threshold = state.decimals === 1 ? 0.025 : 0.0025;

        if (Math.abs(difference) <= threshold) {
            state.current = state.target;
        } else {
            const smoothing = 1 - Math.exp(-deltaTime / 85);
            state.current += difference * smoothing;
            stillMoving = true;
        }

        element.dataset.current = String(state.current);
        element.textContent = state.current.toFixed(state.decimals);
    });

    if (stillMoving) {
        numberFrame = requestAnimationFrame(updateAnimatedNumbers);
    } else {
        numberFrame = null;
        numberFrameTime = 0;
    }
}

function setGauge(value, label, phase) {
    currentSpeed = Number.isFinite(value) ? Math.max(0, value) : 0;

    el.gaugeLabel.textContent = label;
    el.gaugePhase.innerHTML =
        `<span class="phase-dot"></span>${phase}`;

    const percentage = Math.min(currentSpeed / 1000, 1);
    const offset = 377 - 377 * percentage;

    el.gaugeProgress.style.strokeDashoffset = offset;

    animateNumber(el.speedValue, convertSpeed(currentSpeed), unitDecimals());
}

function setProgress(value, label) {
    const percentage = Math.min(100, Math.max(0, value));

    el.progressFill.style.width = `${percentage}%`;
    el.progressPercent.textContent = `${Math.round(percentage)}%`;
    el.progressText.textContent = label;
}

function showToast(message) {
    el.toastMessage.textContent = message;
    el.toast.classList.add("show");

    clearTimeout(toastTimeout);

    toastTimeout = setTimeout(() => {
        el.toast.classList.remove("show");
    }, 2600);
}

function setButtonState(state) {
    const settings = {
        idle: {
            text: "START SPEED TEST",
            icon: "play",
            color: "linear-gradient(105deg, #91d936, #63b516)"
        },
        running: {
            text: "STOP TEST",
            icon: "square",
            color: "linear-gradient(105deg, #dc5d6d, #b64b78)"
        },
        finished: {
            text: "TEST AGAIN",
            icon: "refresh-cw",
            color: "linear-gradient(105deg, #91d936, #63b516)"
        }
    };

    const config = settings[state];

    el.startText.textContent = config.text;
    el.startIcon.setAttribute("data-lucide", config.icon);
    el.startButton.style.background = config.color;
    el.startButton.disabled = false;

    lucide.createIcons();
}

function getHistory() {
    try {
        const history = JSON.parse(
            localStorage.getItem(STORAGE_KEY) || "[]"
        );

        return Array.isArray(history) ? history : [];
    } catch {
        return [];
    }
}

function saveHistory(result) {
    const history = getHistory();

    history.unshift(result);

    localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(history.slice(0, 20))
    );

    renderHistory();
}

function renderHistory() {
    const history = getHistory();

    if (!history.length) {
        el.historyList.innerHTML = `
            <div class="history-empty">
                <i data-lucide="clock-3"></i>
                <span>No test results yet</span>
                <p>Your completed tests will appear here.</p>
            </div>
        `;

        lucide.createIcons();
        return;
    }

    el.historyList.innerHTML = history.map((item, index) => {
        const date = new Date(item.date);

        const dateText = date.toLocaleDateString("en-US", {
            day: "2-digit",
            month: "short",
            year: "numeric"
        });

        const timeText = date.toLocaleTimeString("en-US", {
            hour: "2-digit",
            minute: "2-digit"
        });

        return `
            <div class="history-row">
                <div class="history-date">
                    ${dateText} · ${timeText}
                </div>
                <div class="history-number download">
                    ${formatSpeed(convertSpeed(item.download))} ${selectedUnit}
                </div>
                <div class="history-number upload">
                    ${formatSpeed(convertSpeed(item.upload))} ${selectedUnit}
                </div>
                <div class="history-number ping">
                    ${formatLatency(item.ping)}
                </div>
                <div class="history-number">
                    ${formatLatency(item.jitter)}
                </div>
                <button class="history-action"
                    data-share="${index}"
                    aria-label="Share result">
                    <i data-lucide="share-2"></i>
                </button>
            </div>
        `;
    }).join("");

    lucide.createIcons();
}

function drawChart() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (!rect.width || !rect.height) return;

    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);

    const width = rect.width;
    const height = rect.height;

    const padding = {
        top: 15,
        bottom: 20,
        left: 8,
        right: 8
    };

    const graphWidth = width - padding.left - padding.right;
    const graphHeight = height - padding.top - padding.bottom;

    const allValues = [
        ...downloadSamples,
        ...uploadSamples
    ].map(convertSpeed);

    const maxValue = Math.max(10, ...allValues) * 1.2;

    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(35,45,28,0.10)";

    for (let i = 0; i <= 4; i++) {
        const y = padding.top + graphHeight * (i / 4);

        ctx.beginPath();
        ctx.moveTo(padding.left, y);
        ctx.lineTo(width - padding.right, y);
        ctx.stroke();
    }

    function drawLine(samples, color, fillColor) {
        if (!samples.length) return;

        const points = samples.slice(-40).map(convertSpeed);
        const step = graphWidth / 39;

        const coordinates = points.map((value, index) => ({
            x: padding.left + (index + (40 - points.length)) * step,
            y: padding.top + graphHeight -
                (Math.min(value, maxValue) / maxValue) * graphHeight
        }));

        const gradient = ctx.createLinearGradient(
            0,
            padding.top,
            0,
            height
        );

        gradient.addColorStop(0, fillColor);
        gradient.addColorStop(1, "rgba(0,0,0,0)");

        ctx.beginPath();
        ctx.moveTo(coordinates[0].x, height - padding.bottom);

        coordinates.forEach(point => {
            ctx.lineTo(point.x, point.y);
        });

        const last = coordinates[coordinates.length - 1];

        ctx.lineTo(last.x, height - padding.bottom);
        ctx.closePath();

        ctx.fillStyle = gradient;
        ctx.fill();

        ctx.beginPath();

        coordinates.forEach((point, index) => {
            if (index === 0) {
                ctx.moveTo(point.x, point.y);
            } else {
                const previous = coordinates[index - 1];
                const middleX = (previous.x + point.x) / 2;
                const middleY = (previous.y + point.y) / 2;

                ctx.quadraticCurveTo(
                    previous.x,
                    previous.y,
                    middleX,
                    middleY
                );
            }
        });

        ctx.lineTo(last.x, last.y);
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.2;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.shadowColor = color;
        ctx.shadowBlur = 9;
        ctx.stroke();
        ctx.shadowBlur = 0;
    }

    drawLine(
        downloadSamples,
        "#16865b",
        "rgba(22,134,91,0.17)"
    );

    drawLine(
        uploadSamples,
        "#79cf18",
        "rgba(121,207,24,0.16)"
    );

    el.chartEmpty.style.display = allValues.length
        ? "none"
        : "flex";
}

function updateChartData(results, type) {
    if (type === "download") {
        const points = results.getDownloadBandwidthPoints();

        if (points.length > lastDownloadCount) {
            const newPoints = points.slice(lastDownloadCount);

            newPoints.forEach(point => {
                const value = toMbps(point.bps);

                if (Number.isFinite(value)) {
                    downloadSamples.push(value);
                }
            });

            lastDownloadCount = points.length;
        }
    }

    if (type === "upload") {
        const points = results.getUploadBandwidthPoints();

        if (points.length > lastUploadCount) {
            const newPoints = points.slice(lastUploadCount);

            newPoints.forEach(point => {
                const value = toMbps(point.bps);

                if (Number.isFinite(value)) {
                    uploadSamples.push(value);
                }
            });

            lastUploadCount = points.length;
        }
    }

    drawChart();
}

function updatePhaseResults(results, type) {
    updateChartData(results, type);

    if (type === "download") {
        const points = results.getDownloadBandwidthPoints();
        const latest = points[points.length - 1];

        if (latest && Number.isFinite(latest.bps)) {
            const speed = toMbps(latest.bps);
            liveDownloadMbps = speed;

            animateNumber(el.downloadValue, convertSpeed(speed), unitDecimals());
            setGauge(speed, "DOWNLOAD", "MEASURING DOWNLOAD");
        }
    }

    if (type === "upload") {
        const points = results.getUploadBandwidthPoints();
        const latest = points[points.length - 1];

        if (latest && Number.isFinite(latest.bps)) {
            const speed = toMbps(latest.bps);
            liveUploadMbps = speed;

            animateNumber(el.uploadValue, convertSpeed(speed), unitDecimals());
            setGauge(speed, "UPLOAD", "MEASURING UPLOAD");
        }
    }
}

function runBandwidthPhase(type, startProgress, progressRange) {
    return new Promise((resolve, reject) => {
        const isDownload = type === "download";

        currentStage = type;

        lastDownloadCount = 0;
        lastUploadCount = 0;

        const label = isDownload ? "DOWNLOAD" : "UPLOAD";
        const title = isDownload
            ? "Testing download speed"
            : "Testing upload speed";

        const status = isDownload
            ? "Measuring your download performance"
            : "Measuring your upload performance";

        el.testStatus.textContent = status;
        el.chartStatus.textContent = label;

        setGauge(0, label, `MEASURING ${label}`);
        setProgress(startProgress, title);

        const phaseStart = performance.now();

        const engine = new SpeedTest({
            autoStart: false,
            abortTestDuration: selectedDuration,
            bandwidthMinRequestDuration: 10,
            bandwidthFinishRequestDuration: 100000,
            measurements: [
                {
                    type,
                    bytes: DOWNLOAD_BYTES,
                    count: REQUEST_COUNT
                }
            ]
        });

        activeEngine = engine;

        engine.onResultsChange = event => {
            if (!running || event.type !== type) return;

            updatePhaseResults(engine.results, type);
        };

        engine.onError = (error, statusCode) => {
            console.warn(
                `${type} measurement error:`,
                error,
                statusCode
            );
        };

        engine.onFinish = results => {
            cancelAnimationFrame(progressFrame);

            if (!running) return;

            const bandwidth = type === "download"
                ? results.getDownloadBandwidth()
                : results.getUploadBandwidth();

            const points = type === "download"
                ? results.getDownloadBandwidthPoints()
                : results.getUploadBandwidthPoints();

            let finalSpeed = Number.isFinite(bandwidth)
                ? toMbps(bandwidth)
                : 0;

            if (!finalSpeed && points.length) {
                const valid = points
                    .filter(point => Number.isFinite(point.bps))
                    .map(point => point.bps);

                if (valid.length) {
                    finalSpeed = toMbps(
                        valid.reduce((sum, value) => sum + value, 0) /
                        valid.length
                    );
                }
            }

            if (type === "download") {
                finalResults.download = finalSpeed;
                liveDownloadMbps = finalSpeed;
                animateNumber(el.downloadValue, convertSpeed(finalSpeed), unitDecimals());
            } else {
                finalResults.upload = finalSpeed;
                liveUploadMbps = finalSpeed;
                animateNumber(el.uploadValue, convertSpeed(finalSpeed), unitDecimals());
            }

            setGauge(finalSpeed, label, `${label} COMPLETED`);

            resolve(finalSpeed);
        };

        function updateTimer() {
            if (!running) return;

            const elapsed = performance.now() - phaseStart;
            const fraction = Math.min(elapsed / selectedDuration, 1);
            const remaining = Math.max(
                0,
                Math.ceil((selectedDuration - elapsed) / 1000)
            );

            const currentProgress =
                startProgress + fraction * progressRange;

            setProgress(
                currentProgress,
                `${title} · ${remaining}s remaining`
            );

            if (fraction < 1) {
                progressFrame = requestAnimationFrame(updateTimer);
            }
        }

        progressFrame = requestAnimationFrame(updateTimer);

        try {
            engine.play();
        } catch (error) {
            cancelAnimationFrame(progressFrame);
            reject(error);
        }

        activeResolve = resolve;
    });
}

function runLatencyPhase() {
    return new Promise(resolve => {
        el.testStatus.textContent = "Checking ping and jitter";
        el.chartStatus.textContent = "LATENCY";

        setGauge(0, "PING", "MEASURING LATENCY");
        setProgress(96, "Measuring connection latency");

        const engine = new SpeedTest({
            autoStart: false,
            abortTestDuration: 8000,
            measurements: [
                {
                    type: "latency",
                    numPackets: 12
                }
            ]
        });

        activeEngine = engine;

        let resolved = false;

        const complete = results => {
            if (resolved) return;

            resolved = true;
            clearTimeout(timeout);

            const ping = results.getUnloadedLatency();
            const jitter = results.getUnloadedJitter();

            finalResults.ping = Number.isFinite(ping) ? ping : null;
            finalResults.jitter = Number.isFinite(jitter) ? jitter : null;

            if (Number.isFinite(finalResults.ping)) {
                animateNumber(el.pingValue, finalResults.ping, 1);
            }

            if (Number.isFinite(finalResults.jitter)) {
                animateNumber(el.jitterValue, finalResults.jitter, 1);
            }

            resolve();
        };

        const timeout = setTimeout(() => {
            if (engine.isRunning) engine.pause();
            complete(engine.results);
        }, 9500);

        engine.onFinish = complete;

        engine.onError = (error, statusCode) => {
            console.warn("Latency measurement:", error, statusCode);
        };

        try {
            engine.play();
        } catch (error) {
            console.warn(error);
            complete(engine.results);
        }

        activeResolve = () => {
            if (resolved) return;

            resolved = true;
            clearTimeout(timeout);
            resolve();
        };
    });
}

async function getServerInfo() {
    try {
        const response = await fetch(
            "https://speed.cloudflare.com/meta",
            { cache: "no-store" }
        );

        if (!response.ok) throw new Error("Server unavailable");

        const data = await response.json();

        const location = [
            data.city,
            data.regionCode || data.region,
            data.country
        ].filter(Boolean).join(", ");

        el.serverName.textContent = location
            ? `Cloudflare · ${location}`
            : "Cloudflare · Auto server";
    } catch {
        el.serverName.textContent = "Cloudflare · Auto server";
    }
}

function setNetworkType() {
    const connection =
        navigator.connection ||
        navigator.mozConnection ||
        navigator.webkitConnection;

    el.networkType.textContent = connection?.effectiveType
        ? connection.effectiveType.toUpperCase()
        : "BROWSER";
}

function finishTest() {
    running = false;
    finished = true;
    activeEngine = null;
    activeResolve = null;

    cancelAnimationFrame(progressFrame);

    el.testStatus.textContent = "Your test is complete";
    el.chartStatus.textContent = "COMPLETED";

    setProgress(100, "All measurements completed");
    if (numberFrame !== null) {
        cancelAnimationFrame(numberFrame);
        numberFrame = null;
    }
    numberTargets.clear();
    numberFrameTime = 0;
    el.speedValue.textContent = "";
    el.speedValue.dataset.current = "0";
    el.gaugeProgress.style.strokeDashoffset = 377;
    el.gaugeLabel.textContent = "COMPLETE";
    el.gaugePhase.innerHTML = '<span class="phase-dot"></span>TEST COMPLETED';

    el.downloadLatency.textContent =
        formatLatency(finalResults.downloadLatency);

    el.uploadLatency.textContent =
        formatLatency(finalResults.uploadLatency);

    const result = {
        date: new Date().toISOString(),
        ...finalResults
    };

    saveHistory(result);
    setButtonState("finished");
    el.testDuration.disabled = false;
    el.speedUnit.disabled = false;

    showToast("Speed test completed successfully");
    drawChart();
}

async function startTest() {
    if (running) {
        stopTest();
        return;
    }

    resetTest();

    running = true;
    cancelled = false;
    finished = false;

    selectedDuration = Math.min(60000, Math.max(10000, Number(el.testDuration.value || 10) * 1000));
    el.testDuration.disabled = true;
    el.speedUnit.disabled = true;

    setButtonState("running");

    el.testStatus.textContent = "Preparing download test";
    el.chartStatus.textContent = "STARTING";

    showToast("Speed test started");

    try {
        await runBandwidthPhase("download", 0, 45);

        if (cancelled || !running) return;

        el.testStatus.textContent = "Download complete · Starting upload";
        el.chartStatus.textContent = "UPLOAD";
        setProgress(50, "Switching to upload test");

        if (cancelled || !running) return;

        await runBandwidthPhase("upload", 50, 45);

        if (cancelled || !running) return;

        setProgress(96, "Bandwidth tests completed");

        await runLatencyPhase();

        if (cancelled || !running) return;

        finishTest();

    } catch (error) {
        console.error("Speed test failed:", error);

        running = false;
        activeEngine = null;
        activeResolve = null;

        el.testStatus.textContent = "Test failed";
        el.chartStatus.textContent = "ERROR";

        setButtonState("idle");
        el.testDuration.disabled = false;
        el.speedUnit.disabled = false;

        showToast("Unable to complete speed test. Please retry.");
    }
}

function stopTest() {
    if (!running) return;

    cancelled = true;
    running = false;

    cancelAnimationFrame(progressFrame);

    if (activeEngine?.isRunning) {
        activeEngine.pause();
    }

    const resolve = activeResolve;

    activeEngine = null;
    activeResolve = null;

    if (resolve) resolve();

    el.testStatus.textContent = "Test stopped";
    el.chartStatus.textContent = "STOPPED";

    setGauge(currentSpeed, "STOPPED", "TEST INTERRUPTED");

    setProgress(
        Number(el.progressPercent.textContent) || 0,
        "Test stopped by user"
    );

    setButtonState("idle");
    el.testDuration.disabled = false;
    el.speedUnit.disabled = false;
    showToast("Speed test stopped");
}

function resetTest() {
    if (activeEngine?.isRunning) {
        activeEngine.pause();
    }

    cancelAnimationFrame(progressFrame);

    activeEngine = null;
    activeResolve = null;

    running = false;
    cancelled = false;
    finished = false;
    currentSpeed = 0;
    liveDownloadMbps = 0;
    liveUploadMbps = 0;
    currentStage = "idle";

    downloadSamples = [];
    uploadSamples = [];

    lastDownloadCount = 0;
    lastUploadCount = 0;

    finalResults = {
        download: 0,
        upload: 0,
        ping: null,
        jitter: null,
        downloadLatency: null,
        uploadLatency: null
    };

    el.testStatus.textContent = "Ready when you are";
    el.chartStatus.textContent = "IDLE";

    if (numberFrame !== null) {
        cancelAnimationFrame(numberFrame);
        numberFrame = null;
    }

    numberFrameTime = 0;
    numberTargets.clear();

    el.downloadValue.textContent = "0.00";
    el.uploadValue.textContent = "0.00";
    el.pingValue.textContent = "0.0";
    el.jitterValue.textContent = "0.0";

    el.downloadLatency.textContent = "0.0";
    el.uploadLatency.textContent = "0.0";

    el.speedValue.textContent = "0.00";
    el.testDuration.disabled = false;
    el.speedUnit.disabled = false;

    [el.speedValue, el.downloadValue, el.uploadValue,
     el.pingValue, el.jitterValue].forEach(element => {
        element.dataset.current = "0";
    });

    el.gaugeProgress.style.strokeDashoffset = 377;

    el.gaugeLabel.textContent = "DOWNLOAD";
    el.gaugePhase.innerHTML =
        '<span class="phase-dot"></span>READY TO TEST';

    setProgress(0, "Waiting to start");
    setButtonState("idle");

    drawChart();
}

function createShareText(result) {
    return [
        "My Internet Speed Test Results",
        "",
        `Download: ${formatSpeed(convertSpeed(result.download))} ${selectedUnit}`,
        `Upload: ${formatSpeed(convertSpeed(result.upload))} ${selectedUnit}`,
        `Ping: ${formatLatency(result.ping)} ms`,
        `Jitter: ${formatLatency(result.jitter)} ms`,
        "",
        "Tested with Speedtest"
    ].join("\n");
}

async function shareResult(result) {
    const text = createShareText(result);

    if (navigator.share) {
        try {
            await navigator.share({
                title: "My Speedtest Results",
                text
            });
        } catch (error) {
            if (error.name !== "AbortError") {
                showToast("Unable to share result");
            }
        }
    } else {
        try {
            await navigator.clipboard.writeText(text);
            showToast("Results copied to clipboard");
        } catch {
            showToast("Clipboard unavailable");
        }
    }
}


el.testDuration.addEventListener("change", () => {
    selectedDuration = Math.min(60000, Math.max(10000, Number(el.testDuration.value || 10) * 1000));
});

el.speedUnit.addEventListener("change", () => {
    selectedUnit = el.speedUnit.value;
    updateUnitLabels();

    if (running) {
        const currentValue = currentStage === "upload" ? liveUploadMbps : liveDownloadMbps;
        animateNumber(el.speedValue, convertSpeed(currentValue), unitDecimals());
        animateNumber(el.downloadValue, convertSpeed(liveDownloadMbps), unitDecimals());
        animateNumber(el.uploadValue, convertSpeed(liveUploadMbps), unitDecimals());
    }

    drawChart();
});

el.startButton.addEventListener("click", startTest);

$("historyButton").addEventListener("click", () => {
    $("results").scrollIntoView({
        behavior: "smooth"
    });
});

$("clearHistoryButton").addEventListener("click", () => {
    if (!getHistory().length) {
        showToast("History is already empty");
        return;
    }

    if (!confirm("Clear all test history?")) return;

    localStorage.removeItem(STORAGE_KEY);
    renderHistory();

    showToast("History cleared");
});

el.historyList.addEventListener("click", event => {
    const button = event.target.closest("[data-share]");

    if (!button) return;

    const result = getHistory()[Number(button.dataset.share)];

    if (result) shareResult(result);
});

window.addEventListener("resize", drawChart);

window.addEventListener("online", () => {
    el.connectionStatus.textContent = "Connected";
});

window.addEventListener("offline", () => {
    el.connectionStatus.textContent = "Offline";
});

setNetworkType();
updateUnitLabels();
getServerInfo();
renderHistory();
drawChart();
setButtonState("idle");
lucide.createIcons();
