from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import Any


RELATION_FIELD_MAP: dict[str, tuple[str, ...]] = {
    "depends": ("Depends", "dependencies", "Dependencies"),
    "imports": ("Imports", "imports"),
    "suggests": ("Suggests", "suggests", "Suggested", "suggested"),
    "linkingto": ("LinkingTo", "linkingto", "linkingTo"),
}

PACKAGE_NAME_PATTERN = re.compile(r"^[A-Za-z][A-Za-z0-9._]*")


@dataclass(frozen=True)
class GraphNode:
    id: str
    label: str
    version: str | None
    is_main: bool


@dataclass(frozen=True)
class GraphEdge:
    source: str
    target: str


def parse_renv_lock(raw_text: str) -> dict[str, Any]:
    payload = json.loads(raw_text)
    if not isinstance(payload, dict):
        raise ValueError("Invalid renv.lock: root must be a JSON object.")

    packages = payload.get("Packages")
    if not isinstance(packages, dict):
        raise ValueError("Invalid renv.lock: missing or invalid 'Packages' object.")

    package_versions: dict[str, str | None] = {}
    for package_name, metadata in packages.items():
        if isinstance(metadata, dict):
            version = metadata.get("Version")
            package_versions[package_name] = str(version) if version else None
        else:
            package_versions[package_name] = None

    graphs: dict[str, dict[str, Any]] = {}
    for relation in ("depends", "imports", "suggests", "linkingto"):
        nodes, edges = _build_relation_graph(packages, package_versions, relation)
        graphs[relation] = {
            "nodes": [node.__dict__ for node in sorted(nodes.values(), key=lambda item: item.id.lower())],
            "edges": [edge.__dict__ for edge in sorted(edges, key=lambda item: (item.source.lower(), item.target.lower()))],
        }

    main_nodes, main_edges = _build_main_packages_only_graph(packages, package_versions)
    graphs["mainpackages"] = {
        "nodes": [node.__dict__ for node in sorted(main_nodes.values(), key=lambda item: item.id.lower())],
        "edges": [edge.__dict__ for edge in sorted(main_edges, key=lambda item: (item.source.lower(), item.target.lower()))],
    }

    main_packages = sorted(
        [
            {
                "name": package_name,
                "version": package_versions.get(package_name),
            }
            for package_name in packages.keys()
        ],
        key=lambda item: item["name"].lower(),
    )

    return {
        "package_count": len(packages),
        "graphs": graphs,
        "main_packages": main_packages,
    }


def _build_main_packages_only_graph(
    packages: dict[str, Any],
    package_versions: dict[str, str | None],
) -> tuple[dict[str, GraphNode], set[GraphEdge]]:
    nodes: dict[str, GraphNode] = {}
    edges: set[GraphEdge] = set()

    for package_name in packages.keys():
        version = package_versions.get(package_name)
        label = f"{package_name}\nv{version}" if version else package_name
        nodes[package_name] = GraphNode(
            id=package_name,
            label=label,
            version=version,
            is_main=True,
        )

    for package_name, metadata in packages.items():
        if not isinstance(metadata, dict):
            continue

        all_dependencies: list[str] = []
        for relation in ("depends", "imports", "suggests", "linkingto"):
            aliases = RELATION_FIELD_MAP[relation]
            all_dependencies.extend(_extract_dependencies(metadata, aliases))

        unique_dependencies: dict[str, None] = {}
        for dependency in all_dependencies:
            unique_dependencies[dependency] = None

        for dependency in unique_dependencies.keys():
            if dependency == "R":
                continue
            if dependency not in packages:
                continue

            edges.add(GraphEdge(source=package_name, target=dependency))

    return nodes, edges


def _build_relation_graph(
    packages: dict[str, Any],
    package_versions: dict[str, str | None],
    relation: str,
) -> tuple[dict[str, GraphNode], set[GraphEdge]]:
    aliases = RELATION_FIELD_MAP[relation]

    nodes: dict[str, GraphNode] = {}
    edges: set[GraphEdge] = set()

    for package_name in packages.keys():
        version = package_versions.get(package_name)
        label = f"{package_name}\nv{version}" if version else package_name
        nodes[package_name] = GraphNode(
            id=package_name,
            label=label,
            version=version,
            is_main=True,
        )

    for package_name, metadata in packages.items():
        if not isinstance(metadata, dict):
            continue

        dependencies = _extract_dependencies(metadata, aliases)
        for dependency in dependencies:
            if dependency == "R":
                continue

            if dependency not in nodes:
                version = package_versions.get(dependency)
                label = f"{dependency}\nv{version}" if version else dependency
                nodes[dependency] = GraphNode(
                    id=dependency,
                    label=label,
                    version=version,
                    is_main=dependency in packages,
                )

            edges.add(GraphEdge(source=package_name, target=dependency))

    return nodes, edges


def _extract_dependencies(metadata: dict[str, Any], field_aliases: tuple[str, ...]) -> list[str]:
    dependencies: list[str] = []

    for field_name in field_aliases:
        if field_name not in metadata:
            continue

        raw_value = metadata[field_name]
        if isinstance(raw_value, list):
            parts = [str(item) for item in raw_value]
        elif isinstance(raw_value, str):
            parts = [item.strip() for item in raw_value.split(",")]
        else:
            continue

        for entry in parts:
            parsed_name = _clean_dependency_name(entry)
            if parsed_name:
                dependencies.append(parsed_name)

    unique: dict[str, None] = {}
    for name in dependencies:
        unique[name] = None
    return list(unique.keys())


def _clean_dependency_name(raw_entry: str) -> str | None:
    entry = raw_entry.strip()
    if not entry:
        return None

    match = PACKAGE_NAME_PATTERN.match(entry)
    if not match:
        return None

    return match.group(0)
