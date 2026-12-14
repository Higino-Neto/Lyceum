import { InfoHint } from "../../../../components/ui/Tip";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Graph from "graphology";
import Sigma from "sigma";
import type { MouseCoords } from "sigma/types";
import forceAtlas2 from "graphology-layout-forceatlas2";
import { BookOpen, Eye, EyeOff, Focus, Layers, Link2, Maximize, Minus, Plus, Search, StickyNote } from "lucide-react";
import toast from "react-hot-toast";
import {
  filterNotes,
  isHighlightOnly,
  noteDisplayTitle,
  NOTE_COLORS,
  type Note,
  type NoteLink,
  type NoteSourceSummary,
} from "../../../../core/notes";
import { useAppSettings } from "../../../../contexts/AppSettingsContext";
import { useLocalStorage } from "../../../../hooks/useLocalStorage";
import { useTranslation } from "../../../../i18n";
import { NOTE_SWATCHES } from "../../noteColors";

interface NotesGraphProps {
  /** Notes in the current scope and filters. */
  notes: Note[];
  allNotes: Note[];
  links: NoteLink[];
  sources: NoteSourceSummary[];
  selectedId: string | null;
  onSelect: (note: Note | null) => void;
  onLink: (noteAId: string, noteBId: string) => void;
}

interface NodeAttributes {
  x: number;
  y: number;
  size: number;
  color: string;
  label: string;
  kind: "note" | "source";
  baseSize: number;
  baseColor: string;
  [key: string]: unknown;
}

interface Palette {
  foreground: string;
  muted: string;
  subtle: string;
  border: string;
  surface: string;
  primary: string;
}

const SOURCE_PREFIX = "source:";
const LAYOUT_FRAMES = 140;

function cssColor(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

function readPalette(): Palette {
  return {
    foreground: cssColor("--foreground", "#e4e4e7"),
    muted: cssColor("--foreground-muted", "#a1a1aa"),
    subtle: cssColor("--foreground-subtle", "#71717a"),
    border: cssColor("--border-strong", "#3f3f46"),
    surface: cssColor("--surface", "#18181b"),
    primary: cssColor("--primary", "#4ade80"),
  };
}

/** Mixes a colour toward the background, for dimmed nodes and edges. */
function fade(color: string, background: string, amount: number): string {
  const parse = (value: string): [number, number, number] => {
    const hex = value.replace("#", "");
    if (/^[0-9a-f]{6}$/i.test(hex)) return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
    const rgb = value.match(/\d+(\.\d+)?/g)?.slice(0, 3).map(Number);
    return rgb && rgb.length === 3 ? [rgb[0]!, rgb[1]!, rgb[2]!] : [128, 128, 128];
  };
  const [r1, g1, b1] = parse(color);
  const [r2, g2, b2] = parse(background);
  const mix = (a: number, b: number) => Math.round(a + (b - a) * amount);
  return `rgb(${mix(r1, r2)}, ${mix(g1, g2)}, ${mix(b1, b2)})`;
}

function drawRoundRect(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  context.beginPath();
  context.moveTo(x + radius, y);
  context.arcTo(x + width, y, x + width, y + height, radius);
  context.arcTo(x + width, y + height, x, y + height, radius);
  context.arcTo(x, y + height, x, y, radius);
  context.arcTo(x, y, x + width, y, radius);
  context.closePath();
}

/**
 * The map of ideas: notes as dots in their highlight colour, sized by how
 * connected they are, gathered around the books they came from. Hover
 * reveals a note's neighbourhood; Shift+click links two notes.
 */
export default function NotesGraph({ notes, allNotes, links, sources, selectedId, onSelect, onLink }: NotesGraphProps) {
  const { t } = useTranslation();
  const { effectiveTheme } = useAppSettings();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<Sigma<NodeAttributes> | null>(null);
  const graphRef = useRef<Graph<NodeAttributes> | null>(null);
  const positionsRef = useRef(new Map<string, { x: number; y: number }>());
  const hoveredRef = useRef<string | null>(null);
  const selectedRef = useRef<string | null>(selectedId);
  const draggingRef = useRef<{ node: string; moved: boolean } | null>(null);
  const frameRef = useRef<number | null>(null);
  /** Nodes + edges last laid out; the layout runs again only when they change. */
  const structureRef = useRef("");
  const [showHighlights, setShowHighlights] = useLocalStorage("notebook_graph_highlights", false);
  const [groupBySource, setGroupBySource] = useLocalStorage("notebook_graph_sources", true);
  const [query, setQuery] = useState("");
  const [palette, setPalette] = useState<Palette>(() => readPalette());
  const notesById = useMemo(() => new Map(allNotes.map((note) => [note.id, note])), [allNotes]);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onLinkRef = useRef(onLink);
  onLinkRef.current = onLink;
  selectedRef.current = selectedId;

  useEffect(() => {
    // Tokens are applied to the root after a theme change; read them next frame.
    const frame = window.requestAnimationFrame(() => setPalette(readPalette()));
    return () => window.cancelAnimationFrame(frame);
  }, [effectiveTheme]);

  /** Notes on the map: written ones, highlights only when asked, plus their linked notes. */
  const graphNotes = useMemo(() => {
    const visible = new Set(notes.filter((note) => showHighlights || !isHighlightOnly(note)).map((note) => note.id));
    for (const link of links) {
      if (visible.has(link.noteAId) && notesById.has(link.noteBId)) visible.add(link.noteBId);
      if (visible.has(link.noteBId) && notesById.has(link.noteAId)) visible.add(link.noteAId);
    }
    return [...visible].map((id) => notesById.get(id)!).filter(Boolean);
  }, [links, notes, notesById, showHighlights]);

  const graphLinks = useMemo(() => {
    const ids = new Set(graphNotes.map((note) => note.id));
    return links.filter((link) => ids.has(link.noteAId) && ids.has(link.noteBId));
  }, [graphNotes, links]);

  // Build (or rebuild) the graph, keeping positions of nodes already placed.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const positions = positionsRef.current;
    const graph = new Graph<NodeAttributes>({ type: "undirected", multi: false });
    const degree = new Map<string, number>();
    for (const link of graphLinks) {
      degree.set(link.noteAId, (degree.get(link.noteAId) ?? 0) + 1);
      degree.set(link.noteBId, (degree.get(link.noteBId) ?? 0) + 1);
    }
    const sourceTitles = new Map(sources.map((source) => [source.key, source.title]));
    const usedSources = new Set<string>();
    const golden = Math.PI * (3 - Math.sqrt(5));
    // Sunflower spiral, with a little jitter: nodes must never start on the
    // same spot (the layout cannot pull apart two identical positions).
    const placeholder = (index: number, total: number, ring = 1, turn = 0) => {
      const radius = 10 * ring * Math.sqrt((index + 0.5) / Math.max(1, total));
      const angle = index * golden + turn;
      return {
        x: Math.cos(angle) * radius + (Math.random() - 0.5) * 0.5,
        y: Math.sin(angle) * radius + (Math.random() - 0.5) * 0.5,
      };
    };

    graphNotes.forEach((note, index) => {
      const written = !isHighlightOnly(note);
      const size = (written ? 5 : 3) + Math.sqrt(degree.get(note.id) ?? 0) * 3;
      const position = positions.get(note.id) ?? placeholder(index, graphNotes.length);
      graph.addNode(note.id, {
        ...position,
        size,
        baseSize: size,
        color: NOTE_SWATCHES[note.color],
        baseColor: NOTE_SWATCHES[note.color],
        label: noteDisplayTitle(note, 34) || t("notes:untitled"),
        kind: "note",
      });
      if (note.sourceKey) usedSources.add(note.sourceKey);
    });

    if (groupBySource) {
      [...usedSources].forEach((key, index) => {
        const id = `${SOURCE_PREFIX}${key}`;
        const position = positions.get(id) ?? placeholder(index, usedSources.size, 0.6, Math.PI);
        graph.addNode(id, {
          ...position,
          size: 9,
          baseSize: 9,
          color: palette.muted,
          baseColor: palette.muted,
          label: sourceTitles.get(key) ?? key,
          kind: "source",
        });
      });
      for (const note of graphNotes) {
        if (note.sourceKey && graph.hasNode(`${SOURCE_PREFIX}${note.sourceKey}`)) {
          graph.addEdge(note.id, `${SOURCE_PREFIX}${note.sourceKey}`, { size: 0.6, color: fade(palette.border, palette.surface, 0.35), kind: "source", weight: 0.6 });
        }
      }
    }
    for (const link of graphLinks) {
      if (!graph.hasEdge(link.noteAId, link.noteBId)) {
        graph.addEdge(link.noteAId, link.noteBId, { size: 1.6, color: fade(palette.primary, palette.surface, 0.25), kind: "link", weight: 2 });
      }
    }

    graphRef.current = graph;
    const renderer = new Sigma<NodeAttributes>(graph, container, {
      allowInvalidContainer: true,
      renderEdgeLabels: false,
      labelFont: "system-ui, -apple-system, Segoe UI, sans-serif",
      labelSize: 12,
      labelWeight: "500",
      labelColor: { color: palette.foreground },
      labelDensity: 0.35,
      labelGridCellSize: 90,
      labelRenderedSizeThreshold: 4,
      zIndex: true,
      minCameraRatio: 0.08,
      maxCameraRatio: 6,
      stagePadding: 90,
      defaultDrawNodeHover: (context, data, settings) => {
        if (!data.label) return;
        const size = settings.labelSize;
        context.font = `600 ${size}px ${settings.labelFont}`;
        const width = context.measureText(data.label).width;
        const x = data.x + data.size + 6;
        const y = data.y - size / 2 - 5;
        context.fillStyle = palette.surface;
        context.shadowColor = "rgba(0, 0, 0, 0.25)";
        context.shadowBlur = 10;
        drawRoundRect(context, x - 6, y, width + 12, size + 10, 6);
        context.fill();
        context.shadowBlur = 0;
        context.strokeStyle = palette.border;
        context.lineWidth = 1;
        context.stroke();
        context.beginPath();
        context.arc(data.x, data.y, data.size + 3, 0, Math.PI * 2);
        context.strokeStyle = palette.foreground;
        context.lineWidth = 2;
        context.stroke();
        context.fillStyle = palette.foreground;
        context.fillText(data.label, x, data.y + size / 3);
      },
      nodeReducer: (node, data) => {
        const focus = hoveredRef.current ?? selectedRef.current;
        const result: Partial<typeof data> & Record<string, unknown> = { ...data };
        if (node === selectedRef.current) {
          result.highlighted = true;
          result.size = data.baseSize + 3;
          result.zIndex = 2;
        }
        if (focus && graph.hasNode(focus) && node !== focus && !graph.areNeighbors(node, focus)) {
          result.color = fade(data.baseColor, palette.surface, 0.8);
          result.label = "";
          result.zIndex = 0;
        } else if (focus) {
          result.zIndex = Math.max(1, Number(result.zIndex ?? 1));
          result.forceLabel = node === focus || graph.areNeighbors(node, focus);
        }
        if (data.kind === "source") {
          result.forceLabel = result.label ? true : result.forceLabel;
        }
        return result;
      },
      edgeReducer: (edge, data) => {
        const focus = hoveredRef.current ?? selectedRef.current;
        if (!focus || !graph.hasNode(focus)) return data;
        const touches = graph.hasExtremity(edge, focus);
        return touches
          ? { ...data, size: Number(data.size ?? 1) + 0.8, color: data.kind === "link" ? palette.primary : palette.border, zIndex: 1 }
          : { ...data, color: fade(String(data.color ?? palette.border), palette.surface, 0.85), zIndex: 0 };
      },
    });
    rendererRef.current = renderer;

    renderer.on("enterNode", ({ node }) => {
      hoveredRef.current = node;
      container.style.cursor = "pointer";
      renderer.refresh();
    });
    renderer.on("leaveNode", () => {
      hoveredRef.current = null;
      container.style.cursor = "";
      renderer.refresh();
    });
    renderer.on("clickNode", ({ node, event }) => {
      if (draggingRef.current?.moved) return;
      if (node.startsWith(SOURCE_PREFIX)) {
        const display = renderer.getNodeDisplayData(node);
        if (display) void renderer.getCamera().animate({ x: display.x, y: display.y, ratio: 0.45 }, { duration: 450 });
        return;
      }
      const current = selectedRef.current;
      if (event.original.shiftKey && current && current !== node && graph.hasNode(current)) {
        onLinkRef.current(current, node);
        toast.success(t("notes:graph.linked"));
        return;
      }
      onSelectRef.current(notesById.get(node) ?? null);
    });
    renderer.on("clickStage", () => onSelectRef.current(null));

    // Drag nodes to arrange the map by hand.
    renderer.on("downNode", ({ node }) => {
      draggingRef.current = { node, moved: false };
      renderer.getCamera().disable();
    });
    const captor = renderer.getMouseCaptor();
    const onMove = (event: MouseCoords) => {
      const drag = draggingRef.current;
      if (!drag) return;
      drag.moved = true;
      const position = renderer.viewportToGraph(event);
      graph.mergeNodeAttributes(drag.node, { x: position.x, y: position.y });
      positions.set(drag.node, { x: position.x, y: position.y });
      event.preventSigmaDefault();
      event.original.preventDefault();
      event.original.stopPropagation();
    };
    const onUp = () => {
      if (!draggingRef.current) return;
      const drag = draggingRef.current;
      window.setTimeout(() => {
        if (draggingRef.current === drag) draggingRef.current = null;
      }, 0);
      renderer.getCamera().enable();
    };
    captor.on("mousemovebody", onMove);
    captor.on("mouseup", onUp);

    // Settle the layout in small steps so it visibly finds its shape.
    const settings = { ...forceAtlas2.inferSettings(graph), gravity: 1.2, scalingRatio: 14, slowDown: 4, barnesHutOptimize: graph.order > 400, adjustSizes: true, edgeWeightInfluence: 1 };
    const structure = `${graph.nodes().sort().join(",")}|${graph.edges().map((edge) => graph.extremities(edge).sort().join("-")).sort().join(",")}`;
    const changed = structure !== structureRef.current;
    const isNew = graph.nodes().some((node) => !positions.has(node));
    structureRef.current = structure;
    let frame = 0;
    // A fresh map settles fully; a new link or note only re-settles briefly.
    const totalFrames = isNew ? LAYOUT_FRAMES : changed ? LAYOUT_FRAMES / 2 : 0;
    const step = () => {
      if (frame >= totalFrames || graph.order < 2) {
        graph.forEachNode((node, attributes) => positions.set(node, { x: attributes.x, y: attributes.y }));
        frameRef.current = null;
        return;
      }
      forceAtlas2.assign(graph, { iterations: frame < 20 ? 4 : 2, settings });
      frame += 1;
      frameRef.current = window.requestAnimationFrame(step);
    };
    step();

    return () => {
      if (frameRef.current) {
        // Interrupted mid-settle: the next build must settle again.
        window.cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
        structureRef.current = "";
      }
      graph.forEachNode((node, attributes) => positions.set(node, { x: attributes.x, y: attributes.y }));
      captor.off("mousemovebody", onMove);
      captor.off("mouseup", onUp);
      renderer.kill();
      rendererRef.current = null;
      graphRef.current = null;
    };
  }, [graphLinks, graphNotes, groupBySource, notesById, palette, sources, t]);

  // Selection changes only restyle (and bring the node into view).
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    renderer.refresh();
    if (selectedId && graphRef.current?.hasNode(selectedId)) {
      const display = renderer.getNodeDisplayData(selectedId);
      const camera = renderer.getCamera();
      if (display && (Math.abs(display.x - camera.x) > 0.35 * camera.ratio || Math.abs(display.y - camera.y) > 0.35 * camera.ratio)) {
        void camera.animate({ x: display.x, y: display.y }, { duration: 350 });
      }
    }
  }, [selectedId]);

  const searchResults = useMemo(
    () => (query.trim() ? filterNotes(graphNotes, { query }).slice(0, 6) : []),
    [graphNotes, query],
  );

  const focusNote = useCallback((note: Note) => {
    setQuery("");
    onSelect(note);
    const renderer = rendererRef.current;
    const display = renderer?.getNodeDisplayData(note.id);
    if (renderer && display) void renderer.getCamera().animate({ x: display.x, y: display.y, ratio: 0.35 }, { duration: 450 });
  }, [onSelect]);

  const camera = () => rendererRef.current?.getCamera();
  const colorCounts = useMemo(() => {
    const counts = new Map(NOTE_COLORS.map((color) => [color, 0]));
    for (const note of graphNotes) counts.set(note.color, (counts.get(note.color) ?? 0) + 1);
    return counts;
  }, [graphNotes]);

  return (
    <div className="relative h-full w-full overflow-hidden bg-surface">
      {/* Soft dotted backdrop: the map reads as a canvas, not a list. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-60"
        style={{ backgroundImage: `radial-gradient(${fade(palette.border, palette.surface, 0.4)} 1px, transparent 1px)`, backgroundSize: "22px 22px" }}
      />
      <div ref={containerRef} className="absolute inset-0" aria-label={t("notes:graph.label")} role="img" />

      {graphNotes.length === 0 && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-8 text-center">
          <p className="flex items-center gap-1 text-sm font-medium text-foreground">
            {t("notes:graph.emptyTitle")}
            <InfoHint text={t("notes:graph.emptyBody")} />
          </p>
        </div>
      )}

      <div className="absolute left-3 top-3 z-10 w-64 max-w-[calc(100%-24px)]">
        <label className="flex h-8 items-center gap-2 rounded-md border border-border-strong bg-overlay px-2 shadow-sm backdrop-blur">
          <Search size={13} className="text-foreground-subtle" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && searchResults[0]) focusNote(searchResults[0]);
              if (event.key === "Escape") setQuery("");
            }}
            placeholder={t("notes:graph.search")}
            className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-input-placeholder"
          />
        </label>
        {searchResults.length > 0 && (
          <ul className="mt-1 overflow-hidden rounded-md border border-border-strong bg-overlay py-1 shadow-xl backdrop-blur">
            {searchResults.map((note) => (
              <li key={note.id}>
                <button
                  type="button"
                  onClick={() => focusNote(note)}
                  className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-xs text-foreground-muted hover:bg-surface-muted hover:text-foreground"
                >
                  <span className="h-2 w-2 flex-shrink-0 rounded-full" style={{ backgroundColor: NOTE_SWATCHES[note.color] }} />
                  <span className="truncate">{noteDisplayTitle(note, 60) || t("notes:untitled")}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="absolute right-3 top-3 z-10 flex flex-col gap-1 rounded-md border border-border-strong bg-overlay p-1 shadow-sm backdrop-blur">
        {[
          { label: t("notes:graph.zoomIn"), icon: Plus, run: () => void camera()?.animatedZoom({ duration: 250 }) },
          { label: t("notes:graph.zoomOut"), icon: Minus, run: () => void camera()?.animatedUnzoom({ duration: 250 }) },
          { label: t("notes:graph.fit"), icon: Maximize, run: () => void camera()?.animatedReset({ duration: 350 }) },
        ].map(({ label, icon: Icon, run }) => (
          <button key={label} type="button" title={label} aria-label={label} onClick={run} className="flex h-7 w-7 items-center justify-center rounded-sm text-foreground-muted hover:bg-surface-muted hover:text-foreground">
            <Icon size={14} />
          </button>
        ))}
        {selectedId && (
          <button
            type="button"
            title={t("notes:graph.focusSelected")}
            aria-label={t("notes:graph.focusSelected")}
            onClick={() => {
              const note = notesById.get(selectedId);
              if (note) focusNote(note);
            }}
            className="flex h-7 w-7 items-center justify-center rounded-sm text-foreground-muted hover:bg-surface-muted hover:text-foreground"
          >
            <Focus size={14} />
          </button>
        )}
      </div>

      <div className="absolute bottom-3 left-3 right-3 z-10 flex flex-wrap items-end justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1 rounded-md border border-border-strong bg-overlay p-1 text-xs shadow-sm backdrop-blur">
          <button
            type="button"
            aria-pressed={showHighlights}
            onClick={() => setShowHighlights(!showHighlights)}
            className={`flex h-7 items-center gap-1.5 rounded-sm px-2 transition-colors ${showHighlights ? "bg-primary-muted text-primary" : "text-foreground-muted hover:bg-surface-muted"}`}
          >
            {showHighlights ? <Eye size={13} /> : <EyeOff size={13} />}
            {t("notes:graph.highlights")}
          </button>
          <button
            type="button"
            aria-pressed={groupBySource}
            onClick={() => setGroupBySource(!groupBySource)}
            className={`flex h-7 items-center gap-1.5 rounded-sm px-2 transition-colors ${groupBySource ? "bg-primary-muted text-primary" : "text-foreground-muted hover:bg-surface-muted"}`}
          >
            {groupBySource ? <BookOpen size={13} /> : <Layers size={13} />}
            {t("notes:graph.sources")}
          </button>
          <span className="mx-1 h-4 w-px bg-border" />
          {NOTE_COLORS.filter((color) => (colorCounts.get(color) ?? 0) > 0).map((color) => (
            <span key={color} className="flex items-center gap-1 px-1 text-foreground-subtle" title={t(`notes:color.${color}`)}>
              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: NOTE_SWATCHES[color] }} />
              {colorCounts.get(color)}
            </span>
          ))}
        </div>
        <p className="flex items-center gap-2.5 rounded-md bg-overlay/80 py-0.5 pl-2 pr-0.5 text-[11px] tabular-nums text-foreground-subtle backdrop-blur">
          <span className="inline-flex items-center gap-1"><StickyNote size={11} />{graphNotes.length}</span>
          <span className="inline-flex items-center gap-1"><Link2 size={11} />{graphLinks.length}</span>
          <InfoHint text={t("notes:graph.hint", { notes: graphNotes.length, links: graphLinks.length })} />
        </p>
      </div>
    </div>
  );
}
