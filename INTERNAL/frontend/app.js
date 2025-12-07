const API = "http://localhost:7001";

let places = [];
let riderId = null;
let originPlaceId = null;
let destPlaceId = null;
let currentRouteNodes = [];
let currentRideId = null;
// Animation state
let isAnimatingRide = false;
let animationStartTime = 0;
let animationDurationMs = 0;
let carPosition = null; // {x, y} or null when idle
let matchIntervalId = null;



/**
 * Node positions for map drawing.
 * These IDs should match the IDs your backend returns in /places.
 */
const NODE_LAYOUT = {
    1: {x: 120, y: 430},
    2: {x: 220, y: 330},
    3: {x: 360, y: 330},
    4: {x: 520, y: 260},
    5: {x: 680, y: 260},
    6: {x: 360, y: 430},
    7: {x: 260, y: 210},
    8: {x: 160, y: 510},
    9: {x: 260, y: 120},
    10: {x: 200, y: 60},
    11: {x: 240, y: 510},
    12: {x: 720, y: 180},
    13: {x: 320, y: 40},
    14: {x: 480, y: 480},
    15: {x: 760, y: 60},
};

/**
 * Simple road network: each pair is an undirected road between node IDs.
 * Only moves along these edges are allowed.
 */
/**
 * Simple road network: each pair is an undirected road between node IDs.
 * Only moves along these edges are allowed.
 *
 * This layout makes a small street grid with some diagonals.
 */
const EDGES = [
    // bottom horizontal
    [1, 6],
    [6, 14],

    // mid horizontal
    [2, 3],
    [3, 4],
    [4, 5],

    // upper horizontal
    [10, 13],
    [13, 9],
    [9, 7],

    // far‑right vertical-ish
    [5, 12],
    [12, 15],

    // left vertical “column”
    [1, 2],
    [2, 7],
    [7, 9],
    [1, 8],
    [8, 11],

    // middle vertical “column”
    [2, 3],
    [3, 6],
    [6, 14],

    // mid-right vertical “column”
    [3, 4],
    [4, 12],

    // diagonals / shortcuts
    [2, 6],
    [6, 4],
    [7, 3],
    [9, 3],
    [4, 13],
];

// Build adjacency list from EDGES for pathfinding
function buildAdjacency() {
    const adj = {};
    EDGES.forEach(([a, b]) => {
        if (!adj[a]) adj[a] = [];
        if (!adj[b]) adj[b] = [];
        adj[a].push(b);
        adj[b].push(a);
    });
    return adj;
}


/* ---------- Utilities ---------- */

function log(msg) {
    const el = document.getElementById("log");
    el.textContent += msg + "\n";
    el.scrollTop = el.scrollHeight;
}

function isConnected(a, b) {
    return EDGES.some(([u, v]) => (u === a && v === b) || (u === b && v === a));
}

function getCanvasCoords(e) {
    const canvas = e.target;
    const rect = canvas.getBoundingClientRect();
    return {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
    };
}

function findClosestNode(x, y, threshold = 18) {
    let selectedNode = null;
    let bestDist = Infinity;

    for (let p of places) {
        const pos = NODE_LAYOUT[p.id];
        if (!pos) continue;
        const dx = x - pos.x;
        const dy = y - pos.y;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < threshold && d < bestDist) {
            bestDist = d;
            selectedNode = p.id;
        }
    }
    return selectedNode;
}
/**
 * Find a "suggested" path from originPlaceId to destPlaceId.
 * Not strictly shortest: it prefers slightly longer alternatives when available
 * by doing a random DFS with a limit on steps.
 */
function findSuggestedRoute(originId, destId) {
    const adj = buildAdjacency();

    if (!adj[originId] || !adj[destId]) {
        return null;
    }

    // Limit depth so it does not wander forever
    const maxSteps = 12;

    let bestPath = null;

    function dfs(current, target, visited, path, steps) {
        if (steps > maxSteps) return;
        if (current === target) {
            // keep the longest path we've seen, but still under maxSteps
            if (!bestPath || path.length > bestPath.length) {
                bestPath = path.slice();
            }
            return;
        }

        const neighbors = (adj[current] || []).slice();

        // randomize neighbor order a bit to avoid the same route every time
        neighbors.sort(() => Math.random() - 0.5);

        for (const nb of neighbors) {
            if (visited.has(nb)) continue;
            visited.add(nb);
            path.push(nb);
            dfs(nb, target, visited, path, steps + 1);
            path.pop();
            visited.delete(nb);
        }
    }

    const visited = new Set([originId]);
    dfs(originId, destId, visited, [originId], 0);

    return bestPath;
}


function computeAnimationDurationMs(distanceKm) {
    // Simple fake speed mapping.
    // Example: ~1s per km, clamped between 4s and 15s.
    const base = distanceKm * 1000; // 1s per km
    return Math.min(15000, Math.max(4000, base));
}


/* ---------- API calls & flow ---------- */

async function loadPlaces() {
    try {
        const res = await fetch(`${API}/places`);
        const data = await res.json();
        places = data.places;

        const originSel = document.getElementById("originSelect");
        const destSel = document.getElementById("destSelect");
        originSel.innerHTML = "";
        destSel.innerHTML = "";

        places.forEach(p => {
            const o1 = document.createElement("option");
            o1.value = p.id;
            o1.textContent = p.name;
            originSel.appendChild(o1);

            const o2 = document.createElement("option");
            o2.value = p.id;
            o2.textContent = p.name;
            destSel.appendChild(o2);
        });

        log("Places loaded.");
        drawMap();
    } catch (err) {
        log("Failed to load places. Check backend API.");
    }
}

async function doLogin() {
    const name = document.getElementById("riderName").value.trim();
    const origin = Number(document.getElementById("originSelect").value);
    const dest = Number(document.getElementById("destSelect").value);

    if (!name) {
        alert("Enter rider name");
        return;
    }
    if (!origin || !dest) {
        alert("Select origin and destination");
        return;
    }

    originPlaceId = origin;
    destPlaceId = dest;

    try {
        const res = await fetch(`${API}/login`, {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({
                name,
                origin_place_id: origin,
                destination_place_id: dest,
            }),
        });
        const data = await res.json();
        riderId = data.rider_id;
        log(`Logged in as ${name}, rider_id=${riderId}`);
    } catch (err) {
        log("Login failed");
        return;
    }

    document.getElementById("login-section").style.display = "none";
    document.getElementById("route-section").style.display = "block";

    clearRoute();
    drawMap();
}

/* ---------- Map drawing ---------- */

function drawMap() {
    const canvas = document.getElementById("mapCanvas");
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Draw roads
    ctx.lineWidth = 5;
    ctx.strokeStyle = "rgba(156,163,175,0.9)";
    ctx.lineCap = "round";
    EDGES.forEach(([a, b]) => {
        const pa = NODE_LAYOUT[a];
        const pb = NODE_LAYOUT[b];
        if (!pa || !pb) return;
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.stroke();
    });

    // Draw current route as orange line
        // Draw current route as orange line
    if (currentRouteNodes.length > 1) {
        ctx.lineWidth = 4;
        ctx.strokeStyle = "#f97316";
        ctx.beginPath();
        currentRouteNodes.forEach((nodeId, idx) => {
            const pos = NODE_LAYOUT[nodeId];
            if (!pos) return;
            if (idx === 0) ctx.moveTo(pos.x, pos.y);
            else ctx.lineTo(pos.x, pos.y);
        });
        ctx.stroke();
    }

    // Draw car position (if animating)
    if (carPosition) {
        ctx.beginPath();
        ctx.arc(carPosition.x, carPosition.y, 7, 0, 2 * Math.PI);
        ctx.fillStyle = "#facc15"; // yellow car
        ctx.fill();
        ctx.strokeStyle = "#92400e";
        ctx.lineWidth = 2;
        ctx.stroke();
    }

    // Draw nodes
    ctx.font = "12px system-ui";

    ctx.textBaseline = "middle";

    const currentNodeId =
        currentRouteNodes.length > 0
            ? currentRouteNodes[currentRouteNodes.length - 1]
            : null;

    places.forEach(p => {
        const pos = NODE_LAYOUT[p.id];
        if (!pos) return;

        // Glow / halo for current node
        if (currentNodeId === p.id) {
            ctx.beginPath();
            ctx.arc(pos.x, pos.y, 14, 0, 2 * Math.PI);
            ctx.fillStyle = "rgba(251, 191, 36, 0.25)"; // amber glow
            ctx.fill();
        }

        ctx.beginPath();
        ctx.arc(pos.x, pos.y, 9, 0, 2 * Math.PI);
        if (p.id === originPlaceId) ctx.fillStyle = "#22c55e";
        else if (p.id === destPlaceId) ctx.fillStyle = "#ef4444";
        else ctx.fillStyle = "#3b82f6";
        ctx.fill();

        ctx.strokeStyle = "#020617";
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.fillStyle = "#e5e7eb";
        ctx.fillText(p.name, pos.x + 12, pos.y);
    });

}

/* ---------- Route interaction ---------- */

function setupCanvasClick() {
    const canvas = document.getElementById("mapCanvas");
    canvas.addEventListener("click", e => {
        if (!places.length) return;

        const {x, y} = getCanvasCoords(e);
        const clickedId = findClosestNode(x, y);
        if (!clickedId) {
            log("No node close to click.");
            return;
        }

        // First node must be origin
        if (currentRouteNodes.length === 0) {
            if (clickedId !== originPlaceId) {
                log("Route must start at the origin node.");
                return;
            }
            currentRouteNodes.push(clickedId);
            log("Route: " + currentRouteNodes.join(" -> "));
            drawMap();
            return;
        }

        const last = currentRouteNodes[currentRouteNodes.length - 1];
        if (!isConnected(last, clickedId)) {
            log("You must follow the roads (no off-road jump).");
            return;
        }

        // Optional: avoid immediate duplicates
        if (last === clickedId) {
            return;
        }

        currentRouteNodes.push(clickedId);
        log("Route: " + currentRouteNodes.join(" -> "));
        drawMap();
    });
}

function buildSuggestedRoute() {
    if (!originPlaceId || !destPlaceId) {
        alert("Select origin and destination and login first.");
        return;
    }
    if (originPlaceId === destPlaceId) {
        alert("Origin and destination are the same.");
        return;
    }

    const route = findSuggestedRoute(originPlaceId, destPlaceId);
    if (!route || route.length < 2) {
        log("No suggested route found.");
        return;
    }

    currentRouteNodes = route;
    log("Suggested route: " + currentRouteNodes.join(" -> "));
    document.getElementById("result-section").style.display = "none";
    drawMap();
}


/* ---------- Route & ride actions ---------- */

function clearRoute() {
    currentRouteNodes = [];
    document.getElementById("result-section").style.display = "none";
    drawMap();
    log("Route cleared.");
}

async function resolveRoute() {
    if (currentRouteNodes.length < 2) {
        alert("Select at least 2 nodes in the route.");
        return;
    }

    const riderName = document.getElementById("riderName").value.trim();

    try {
        const res = await fetch(`${API}/resolve-route`, {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({
                rider_name: riderName,
                origin_place_id: originPlaceId,
                destination_place_id: destPlaceId,
                route_nodes: currentRouteNodes,
            }),
        });

        const data = await res.json();
                // Save distance for later animation
        window.__lastResolvedDistanceKm = data.distance_km;


        const names = currentRouteNodes.map(
            id => places.find(p => p.id === id)?.name || id
        );

        document.getElementById("routeInfo").textContent =
            "Route: " + names.join(" → ") +
            ` (distance ~ ${data.distance_km.toFixed(2)} km)`;

        document.getElementById("priceInfo").textContent =
            "Price: ₹" + data.price.toFixed(2);

        document.getElementById("result-section").style.display = "block";
        log("Route resolved. Distance and price calculated.");
    } catch (err) {
        log("Failed to resolve route.");
    }
}
/* ---------- Ride animation ---------- */

function startRideAnimation(distanceKm) {
    if (currentRouteNodes.length < 2) return;

    animationDurationMs = computeAnimationDurationMs(distanceKm);
    animationStartTime = performance.now();
    isAnimatingRide = true;

    // Start at the first node
    const startNode = NODE_LAYOUT[currentRouteNodes[0]];
    carPosition = {x: startNode.x, y: startNode.y};

    requestAnimationFrame(stepRideAnimation);
}

function stepRideAnimation(timestamp) {
    if (!isAnimatingRide || currentRouteNodes.length < 2) return;

    const elapsed = timestamp - animationStartTime;
    let t = elapsed / animationDurationMs;
    if (t >= 1) t = 1;

    // Total segments in the route
    const segments = currentRouteNodes.length - 1;
    const routeT = t * segments;
    const segIndex = Math.min(segments - 1, Math.floor(routeT));
    const segLocalT = routeT - segIndex;

    const fromId = currentRouteNodes[segIndex];
    const toId = currentRouteNodes[segIndex + 1];
    const fromPos = NODE_LAYOUT[fromId];
    const toPos = NODE_LAYOUT[toId];

    if (fromPos && toPos) {
        carPosition = {
            x: fromPos.x + (toPos.x - fromPos.x) * segLocalT,
            y: fromPos.y + (toPos.y - fromPos.y) * segLocalT,
        };
    }

    drawMap();

    if (t < 1) {
        requestAnimationFrame(stepRideAnimation);
    } else {
        // Animation finished
        isAnimatingRide = false;
        carPosition = null;
        drawMap();
        // Mark ride as completed on the backend
        if (currentRideId) {
            completeRideOnServer(currentRideId);
        }
    }
}

async function completeRideOnServer(rideId) {
    try {
        const res = await fetch(`${API}/ride/complete?ride_id=${rideId}`, {
            method: "POST",
        });
        const data = await res.json();
        log("Ride completed: " + JSON.stringify(data));
    } catch (err) {
        log("Failed to complete ride on server.");
    }
}


async function confirmRide() {
    const riderName = document.getElementById("riderName").value.trim();
    const priceText = document.getElementById("priceInfo").textContent;

    if (!priceText.includes("₹")) {
        alert("Resolve route first.");
        return;
    }

    const price = Number(priceText.replace(/[^\d.]/g, ""));
    if (Number.isNaN(price)) {
        alert("Invalid price.");
        return;
    }

    try {
        const res = await fetch(`${API}/request_ride`, {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({
                rider_name: riderName,
                origin_place_id: originPlaceId,
                destination_place_id: destPlaceId,
                price: price,
            }),
        });

        const data = await res.json();
        currentRideId = data.ride_id;
        log("Ride requested. ride_id=" + currentRideId);
        document.getElementById("ride-section").style.display = "block";
        // Start automatic matching every 5 seconds
        if (!matchIntervalId) {
            matchIntervalId = setInterval(() => {
                matchNext();
            }, 5000);
}

    } catch (err) {
        log("Failed to request ride.");
    }
}

async function matchNext() {
    try {
        const res = await fetch(`${API}/match_next`, {method: "POST"});
        const data = await res.json();
        log("Match result: " + JSON.stringify(data));

        // If a ride was actually assigned, stop polling and start the animation
        if (data.ride_id && data.status === "assigned") {
            if (matchIntervalId) {
                clearInterval(matchIntervalId);
                matchIntervalId = null;
            }
            const distanceKm = window.__lastResolvedDistanceKm || 1;
            startRideAnimation(distanceKm);
        }
    } catch (err) {
        log("Failed to match next ride.");
    }
}




async function checkStatus() {
    if (!currentRideId) {
        alert("No ride requested.");
        return;
    }

    try {
        const res = await fetch(`${API}/ride/status?ride_id=${currentRideId}`);
        const data = await res.json();
        const statusText = "Ride status: " + JSON.stringify(data);
        document.getElementById("rideStatus").textContent = statusText;
        log(statusText);
    } catch (err) {
        log("Failed to fetch ride status.");
    }
}

/* ---------- Init ---------- */

window.onload = () => {
    loadPlaces();
    setupCanvasClick();
};
