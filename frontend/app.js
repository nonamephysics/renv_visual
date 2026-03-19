const form = document.getElementById("upload-form");
const fileInput = document.getElementById("file-input");
const statusEl = document.getElementById("status");
const tabsEl = document.getElementById("tabs");
const graphWrapperEl = document.getElementById("graph-wrapper");
const graphEl = document.getElementById("graph");
const findBarEl = document.getElementById("find-bar");
const findInputEl = document.getElementById("find-input");
const clearFindEl = document.getElementById("clear-find");
const findResultEl = document.getElementById("find-result");

let parsedGraphs = null;
let network = null;
let activeTab = "depends";
let currentSearchTerm = "";
let currentGraphNodes = [];
let currentGraphEdges = [];
let currentNodesDataSet = null;
let currentEdgesDataSet = null;
let adjacencyByNode = new Map();

form.addEventListener("submit", async (event) => {
  event.preventDefault();

  const file = fileInput.files?.[0];
  if (!file) {
    setStatus("Choose a .lock file first.", true);
    return;
  }

  const payload = new FormData();
  payload.append("file", file);

  setStatus("Parsing lockfile and building graphs...", false);

  try {
    const response = await fetch("/api/renv/parse", {
      method: "POST",
      body: payload,
    });

    const data = await parseApiPayload(response);
    if (!response.ok) {
      throw new Error(data?.detail || "Failed to parse renv.lock file.");
    }

    if (!data || typeof data !== "object" || !data.graphs || !data.graphs.mainpackages) {
      throw new Error(data?.detail || "Backend returned an invalid response.");
    }

    parsedGraphs = data.graphs;
    currentSearchTerm = "";
    findInputEl.value = "";
    setFindResult("");

    activeTab = "depends";
    setActiveTab(activeTab);
    renderActiveTab(activeTab);

    tabsEl.hidden = false;
    findBarEl.hidden = false;
    setStatus(`Parsed ${data.package_count} packages.`, false);
  } catch (error) {
    setStatus(error.message || "Something went wrong.", true);
    tabsEl.hidden = true;
    findBarEl.hidden = true;
    graphWrapperEl.hidden = true;

    currentGraphNodes = [];
    currentGraphEdges = [];
    currentNodesDataSet = null;
    currentEdgesDataSet = null;
    adjacencyByNode = new Map();

    if (network) {
      network.destroy();
      network = null;
    }
  }
});

tabsEl.addEventListener("click", (event) => {
  const tab = event.target.closest("button[data-tab]");
  if (!tab || !parsedGraphs) {
    return;
  }

  const nextTab = tab.dataset.tab;
  if (!nextTab || nextTab === activeTab) {
    return;
  }

  activeTab = nextTab;
  setActiveTab(nextTab);
  renderActiveTab(nextTab);
});

findInputEl.addEventListener("input", () => {
  currentSearchTerm = findInputEl.value.trim();
  applyFind();
});

clearFindEl.addEventListener("click", () => {
  currentSearchTerm = "";
  findInputEl.value = "";
  applyFind();
});

function setStatus(message, isError) {
  statusEl.textContent = message;
  statusEl.classList.toggle("error", Boolean(isError));
}

function setActiveTab(tabId) {
  tabsEl.querySelectorAll("button[data-tab]").forEach((button) => {
    const isActive = button.dataset.tab === tabId;
    button.classList.toggle("active", isActive);
  });
}

function renderActiveTab(tabId) {
  renderGraph(relationForTab(tabId));
}

function renderGraph(relation) {
  const graph = parsedGraphs?.[relation];
  if (!graph) {
    graphWrapperEl.hidden = true;
    setStatus(`No data available for ${relation}.`, true);

    if (network) {
      network.destroy();
      network = null;
    }

    return;
  }

  graphWrapperEl.hidden = false;

  currentGraphNodes = Array.isArray(graph.nodes) ? graph.nodes : [];
  currentGraphEdges = Array.isArray(graph.edges)
    ? graph.edges.map((edge, index) => ({
        id: `edge-${index}`,
        from: edge.source,
        to: edge.target,
      }))
    : [];

  adjacencyByNode = buildAdjacency(currentGraphEdges);

  currentNodesDataSet = new vis.DataSet(
    currentGraphNodes.map((node) => ({
      id: node.id,
      label: node.label,
      shape: node.is_main ? "dot" : "ellipse",
      size: node.is_main ? 18 : 12,
      hidden: false,
    }))
  );

  currentEdgesDataSet = new vis.DataSet(
    currentGraphEdges.map((edge) => ({
      id: edge.id,
      from: edge.from,
      to: edge.to,
      arrows: "to",
      hidden: false,
    }))
  );

  if (network) {
    network.destroy();
  }

  network = new vis.Network(
    graphEl,
    {
      nodes: currentNodesDataSet,
      edges: currentEdgesDataSet,
    },
    {
      autoResize: true,
      interaction: {
        hover: true,
        navigationButtons: true,
      },
      layout: {
        improvedLayout: true,
        randomSeed: 42,
      },
      physics: {
        enabled: true,
        solver: "forceAtlas2Based",
        forceAtlas2Based: {
          gravitationalConstant: -45,
          springLength: 130,
          springConstant: 0.04,
          avoidOverlap: 1,
        },
        maxVelocity: 35,
        minVelocity: 0.12,
        stabilization: {
          enabled: true,
          iterations: 1000,
          updateInterval: 50,
          fit: true,
        },
      },
      edges: {
        smooth: {
          enabled: false,
        },
      },
    }
  );

  bindNetworkEvents();

  network.once("stabilizationIterationsDone", () => {
    if (!network) {
      return;
    }

    network.setOptions({
      physics: {
        enabled: false,
      },
    });

    if (currentSearchTerm) {
      applyGraphSearch(currentSearchTerm);
      return;
    }

    resetGraphVisibility();
    network.fit({
      animation: false,
    });
  });

  applyFind();
}

function bindNetworkEvents() {
  if (!network) {
    return;
  }

  network.on("selectNode", (params) => {
    if (currentSearchTerm) {
      return;
    }

    const stats = applyNeighborhoodFilter(params.nodes, {
      focus: true,
      select: false,
    });

    setFindResult(
      `Showing ${stats.visibleNodes} connected node(s) and ${stats.visibleEdges} link(s) in ${labelForTab(activeTab)}.`
    );
  });

  network.on("deselectNode", () => {
    if (currentSearchTerm) {
      applyGraphSearch(currentSearchTerm);
      return;
    }

    resetGraphVisibility();
    setFindResult("");
  });
}

function applyFind() {
  if (!parsedGraphs || !network) {
    return;
  }

  const query = String(currentSearchTerm || "").trim();
  if (!query) {
    network.unselectAll();
    resetGraphVisibility();
    setFindResult("");
    return;
  }

  applyGraphSearch(query);
}

function applyGraphSearch(searchTerm) {
  if (!network) {
    return;
  }

  const query = String(searchTerm || "").trim().toLowerCase();
  if (!query) {
    network.unselectAll();
    resetGraphVisibility();
    setFindResult("");
    return;
  }

  const matchingNodeIds = currentGraphNodes
    .filter((node) => String(node?.id || "").toLowerCase().includes(query))
    .map((node) => node.id);

  if (!matchingNodeIds.length) {
    network.unselectAll();
    resetGraphVisibility();
    setFindResult(`No match in ${labelForTab(activeTab)}.`);
    return;
  }

  const stats = applyNeighborhoodFilter(matchingNodeIds, {
    focus: true,
    select: true,
  });

  setFindResult(
    `Found ${matchingNodeIds.length} node(s); showing ${stats.visibleNodes} connected node(s) and ${stats.visibleEdges} link(s) in ${labelForTab(activeTab)}.`
  );
}

function applyNeighborhoodFilter(seedNodeIds, options = {}) {
  const { focus = false, select = false } = options;

  if (!currentNodesDataSet || !currentEdgesDataSet) {
    return {
      visibleNodes: 0,
      visibleEdges: 0,
    };
  }

  const existingNodeIds = new Set(currentGraphNodes.map((node) => node.id));
  const uniqueSeeds = [...new Set(seedNodeIds)].filter((nodeId) => existingNodeIds.has(nodeId));

  if (!uniqueSeeds.length) {
    resetGraphVisibility();
    return {
      visibleNodes: currentGraphNodes.length,
      visibleEdges: currentGraphEdges.length,
    };
  }

  const visibleNodes = new Set(uniqueSeeds);
  for (const nodeId of uniqueSeeds) {
    const neighbors = adjacencyByNode.get(nodeId);
    if (!neighbors) {
      continue;
    }

    for (const neighborId of neighbors) {
      visibleNodes.add(neighborId);
    }
  }

  currentNodesDataSet.update(
    currentGraphNodes.map((node) => ({
      id: node.id,
      hidden: !visibleNodes.has(node.id),
    }))
  );

  let visibleEdgeCount = 0;
  currentEdgesDataSet.update(
    currentGraphEdges.map((edge) => {
      const isVisible = visibleNodes.has(edge.from) && visibleNodes.has(edge.to);
      if (isVisible) {
        visibleEdgeCount += 1;
      }

      return {
        id: edge.id,
        hidden: !isVisible,
      };
    })
  );

  if (select && network) {
    network.selectNodes(uniqueSeeds);
  }

  if (focus && network && uniqueSeeds[0]) {
    network.focus(uniqueSeeds[0], {
      scale: 1.1,
      animation: {
        duration: 350,
        easingFunction: "easeInOutQuad",
      },
    });
  }

  return {
    visibleNodes: visibleNodes.size,
    visibleEdges: visibleEdgeCount,
  };
}

function resetGraphVisibility() {
  if (!currentNodesDataSet || !currentEdgesDataSet) {
    return;
  }

  currentNodesDataSet.update(
    currentGraphNodes.map((node) => ({
      id: node.id,
      hidden: false,
    }))
  );

  currentEdgesDataSet.update(
    currentGraphEdges.map((edge) => ({
      id: edge.id,
      hidden: false,
    }))
  );
}

function buildAdjacency(edges) {
  const adjacency = new Map();

  for (const edge of edges) {
    if (!adjacency.has(edge.from)) {
      adjacency.set(edge.from, new Set());
    }
    if (!adjacency.has(edge.to)) {
      adjacency.set(edge.to, new Set());
    }

    adjacency.get(edge.from).add(edge.to);
    adjacency.get(edge.to).add(edge.from);
  }

  return adjacency;
}

function setFindResult(message) {
  findResultEl.textContent = message;
}

function relationForTab(tabId) {
  if (tabId === "main-packages") {
    return "mainpackages";
  }

  return tabId;
}

function labelForTab(tabId) {
  const tabButton = tabsEl.querySelector(`button[data-tab="${tabId}"]`);
  return tabButton ? tabButton.textContent.trim() : tabId;
}

async function parseApiPayload(response) {
  const contentType = String(response.headers.get("content-type") || "").toLowerCase();
  const responseClone = response.clone();

  if (contentType.includes("application/json")) {
    try {
      return await response.json();
    } catch {
      const text = await responseClone.text();
      return { detail: formatNonJsonError(response.status, text) };
    }
  }

  const text = await response.text();
  return { detail: formatNonJsonError(response.status, text) };
}

function formatNonJsonError(statusCode, responseText) {
  const snippet = String(responseText || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);

  if (!snippet) {
    return `Server returned a non-JSON response (status ${statusCode}).`;
  }

  return `Server returned a non-JSON response (status ${statusCode}): ${snippet}`;
}
