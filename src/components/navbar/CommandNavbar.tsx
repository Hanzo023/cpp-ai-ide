import React, { useState, useRef, useEffect } from 'react';
import {
  Play,
  Layers,
  Share2,
  Download,
  Settings as SettingsIcon,
  Maximize2,
  Minimize2,
  FileCode,
  FolderGit2,
  ChevronRight,
  ChevronDown,
  CheckCircle,
  Wifi,
  WifiOff,
  Radio,
  Bot,
  Activity,
  Shield,
  Code2,
  Zap,
  Sparkles,
  HelpCircle,
} from 'lucide-react';
import { UserAITier } from '../../types';

export interface CodeTemplate {
  id: string;
  name: string;
  description: string;
  category: string;
  code: string;
}

export const CPP_TEMPLATES: CodeTemplate[] = [
  {
    id: 'fast-io',
    name: 'Competitive Programming Fast I/O',
    category: 'Algorithms',
    description: 'Fast I/O template with vector sorting and live stdin stream',
    code: `#include <iostream>
#include <vector>
#include <algorithm>

using namespace std;

// Competitive Programming Fast I/O Template
int main() {
    ios_base::sync_with_stdio(false);
    cin.tie(NULL);

    int n;
    cout << "Enter number of elements: ";
    if (cin >> n) {
        vector<int> a(n);
        cout << "Enter " << n << " integers: ";
        for (int i = 0; i < n; i++) {
            cin >> a[i];
        }
        sort(a.begin(), a.end());
        cout << "Sorted result: ";
        for (int x : a) cout << x << " ";
        cout << "\\n";
    }
    return 0;
}
`,
  },
  {
    id: 'oop-shapes',
    name: 'OOP Class & Inheritance',
    category: 'Object-Oriented',
    description: 'Abstract base class, virtual methods, and derived classes',
    code: `#include <iostream>
#include <string>
#include <vector>

class Shape {
protected:
    std::string name;
public:
    Shape(const std::string& n) : name(n) {}
    virtual ~Shape() = default;
    virtual double area() const = 0;
    virtual void describe() const {
        std::cout << "Shape: " << name << " | Area: " << area() << std::endl;
    }
};

class Rectangle : public Shape {
    double width, height;
public:
    Rectangle(double w, double h) : Shape("Rectangle"), width(w), height(h) {}
    double area() const override { return width * height; }
};

class Circle : public Shape {
    double radius;
public:
    Circle(double r) : Shape("Circle"), radius(r) {}
    double area() const override { return 3.14159 * radius * radius; }
};

int main() {
    Rectangle rect(5.0, 4.0);
    Circle circ(3.0);

    rect.describe();
    circ.describe();

    return 0;
}
`,
  },
  {
    id: 'pointers-heap',
    name: 'Pointers & Heap Memory',
    category: 'Memory Management',
    description: 'Dynamic heap allocation, pointer arithmetic, and safe deallocation',
    code: `#include <iostream>

int main() {
    int size = 5;
    std::cout << "Allocating " << size << " integers on heap..." << std::endl;
    int* data = new int[size];

    for (int i = 0; i < size; i++) {
        data[i] = (i + 1) * 10;
        std::cout << "data[" << i << "] = " << data[i] << " at address " << (void*)&data[i] << std::endl;
    }

    int sum = 0;
    int* ptr = data;
    for (int i = 0; i < size; i++) {
        sum += *ptr;
        ptr++;
    }

    std::cout << "Total sum of heap array = " << sum << std::endl;

    // Clean up memory
    delete[] data;
    std::cout << "Heap memory safely freed." << std::endl;
    return 0;
}
`,
  },
  {
    id: 'recursion-mergesort',
    name: 'Recursion & Merge Sort',
    category: 'Algorithms',
    description: 'Divide-and-conquer recursive merge sort with call stack tracing',
    code: `#include <iostream>
#include <vector>

void merge(std::vector<int>& arr, int l, int m, int r) {
    std::vector<int> left(arr.begin() + l, arr.begin() + m + 1);
    std::vector<int> right(arr.begin() + m + 1, arr.begin() + r + 1);

    int i = 0, j = 0, k = l;
    while (i < left.size() && j < right.size()) {
        arr[k++] = (left[i] <= right[j]) ? left[i++] : right[j++];
    }
    while (i < left.size()) arr[k++] = left[i++];
    while (j < right.size()) arr[k++] = right[j++];
}

void mergeSort(std::vector<int>& arr, int l, int r) {
    if (l < r) {
        int m = l + (r - l) / 2;
        mergeSort(arr, l, m);
        mergeSort(arr, m + 1, r);
        merge(arr, l, m, r);
    }
}

int main() {
    std::vector<int> arr = {38, 27, 43, 3, 9, 82, 10};
    std::cout << "Original array: ";
    for (int x : arr) std::cout << x << " ";
    std::cout << std::endl;

    mergeSort(arr, 0, arr.size() - 1);

    std::cout << "Sorted array: ";
    for (int x : arr) std::cout << x << " ";
    std::cout << std::endl;
    return 0;
}
`,
  },
  {
    id: 'stl-vectors-maps',
    name: 'STL Vectors & Maps',
    category: 'Standard Library',
    description: 'Modern std::vector, std::unordered_map, and lambda transformations',
    code: `#include <iostream>
#include <vector>
#include <unordered_map>
#include <string>

int main() {
    std::unordered_map<std::string, int> freq;
    std::vector<std::string> tokens = {"cpp", "studio", "ai", "cpp", "compiler", "studio", "introspective"};

    for (const auto& word : tokens) {
        freq[word]++;
    }

    std::cout << "STL Token Frequencies:" << std::endl;
    for (const auto& [word, count] : freq) {
        std::cout << "  " << word << ": " << count << std::endl;
    }

    return 0;
}
`,
  },
];

interface CommandNavbarProps {
  activeFileId: string;
  saveStatus: 'saved' | 'saving' | 'unsaved';
  onSelectTemplate: (templateCode: string, name: string) => void;
  isRunning: boolean;
  activeCode: string;
  onRun: () => void;
  onStepDebug: () => void;
  engine: 'introspective' | 'native';
  onToggleEngine: (eng: 'introspective' | 'native') => void;
  fps: number;
  wsStatus: 'connected' | 'reconnecting' | 'offline';
  isLiveVoiceActive: boolean;
  onToggleLiveVoice: () => void;
  isRemoteControlGranted: boolean;
  onToggleRemoteControl: () => void;
  onShareCode: () => void;
  onExportFile: () => void;
  onOpenSettings: () => void;
  tier: UserAITier;
  keyCount?: number;
  zenMode: boolean;
  onToggleZenMode: () => void;
  isAdmin?: boolean;
  buildMode?: 'single' | 'multi';
  onToggleBuildMode?: (mode: 'single' | 'multi') => void;
}

export const CommandNavbar: React.FC<CommandNavbarProps> = ({
  activeFileId,
  saveStatus,
  onSelectTemplate,
  isRunning,
  activeCode,
  onRun,
  onStepDebug,
  engine,
  onToggleEngine,
  buildMode = 'single',
  onToggleBuildMode,
  fps,
  wsStatus,
  isLiveVoiceActive,
  onToggleLiveVoice,
  isRemoteControlGranted,
  onToggleRemoteControl,
  onShareCode,
  onExportFile,
  onOpenSettings,
  tier,
  keyCount = 1,
  zenMode,
  onToggleZenMode,
  isAdmin = false,
}) => {
  const [showTemplateMenu, setShowTemplateMenu] = useState(false);
  const [showTelemetryPopover, setShowTelemetryPopover] = useState(false);
  const templateMenuRef = useRef<HTMLDivElement>(null);
  const telemetryRef = useRef<HTMLDivElement>(null);

  // Close menus on outside click
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (templateMenuRef.current && !templateMenuRef.current.contains(e.target as Node)) {
        setShowTemplateMenu(false);
      }
      if (telemetryRef.current && !telemetryRef.current.contains(e.target as Node)) {
        setShowTelemetryPopover(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  // Tier Badge Styling
  const renderTierBadge = () => {
    switch (tier) {
      case 'paid':
        return (
          <span className="flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[10px] font-mono">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
            Paid Tier
          </span>
        );
      case 'free':
        return (
          <span className="flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-blue-500/20 text-blue-300 border border-blue-500/30 text-[10px] font-mono">
            <span className="w-1.5 h-1.5 rounded-full bg-blue-400" />
            Free Tier
          </span>
        );
      case 'custom':
        return (
          <span className="flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 text-[10px] font-mono">
            <span className="w-1.5 h-1.5 rounded-full bg-cyan-400" />
            Custom
          </span>
        );
      case 'ai-pro-trial':
      default:
        return (
          <span className="flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-300 border border-emerald-500/30 text-[10px] font-mono">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            Google AI Pro (Trial)
          </span>
        );
    }
  };

  return (
    <header className="flex items-center justify-between px-3.5 py-2 bg-[#090d16]/85 backdrop-blur-2xl border-b border-white/[0.08] shadow-[inset_0_1px_1px_rgba(255,255,255,0.12)] select-none z-30 transition-all">
      {/* 1. LEFT ZONE: Brand + Breadcrumb + Template Picker */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2 shrink-0">
          <div className="w-7 h-7 rounded-xl bg-cyan-500/10 border border-cyan-500/25 flex items-center justify-center text-sm shadow-[inset_0_1px_1px_rgba(255,255,255,0.1)]">
            <Zap size={13} className="text-cyan-400" />
          </div>
          <span className="font-extrabold text-xs tracking-tight text-white hidden sm:flex items-center gap-1.5">
            C++ AI Studio
            <span className="text-[9px] uppercase font-mono px-1.5 py-0.2 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/25">
              Liquid
            </span>
          </span>
        </div>

        <div className="h-4 w-[1px] bg-white/[0.08] hidden sm:block shrink-0" />

        {/* Breadcrumb & Saved Status */}
        <div className="flex items-center gap-1.5 text-xs truncate">
          <span className="text-[#94a3b8] hidden md:flex items-center gap-1 font-mono text-[11px] shrink-0">
            <FileCode size={13} />
            workspace
          </span>
          <ChevronRight size={12} className="text-[#64748b] hidden md:block shrink-0" />
          <span className="font-mono text-cyan-300 font-semibold truncate text-[11px]">{activeFileId || 'main.cpp'}</span>

          {saveStatus === 'saving' && (
            <span className="text-[10px] text-[#94a3b8] italic ml-1 shrink-0">Saving...</span>
          )}
          {saveStatus === 'unsaved' && (
            <span className="text-[10px] text-amber-400 flex items-center gap-1 font-mono ml-1 shrink-0">
              • Unsaved (Ctrl+S)
            </span>
          )}
          {saveStatus === 'saved' && (
            <span className="text-[10px] text-emerald-400 flex items-center gap-1 font-mono ml-1 shrink-0">
              <CheckCircle size={10} /> Saved
            </span>
          )}
        </div>

        {/* Template Picker Dropdown */}
        <div className="relative shrink-0" ref={templateMenuRef}>
          <button
            type="button"
            onClick={() => setShowTemplateMenu(!showTemplateMenu)}
            className="flex items-center gap-1 px-2 py-1 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.08] text-[11px] font-mono text-[#cbd5e1] hover:text-white transition"
            title="Quick-load standard C++ templates"
          >
            <Code2 size={12} className="text-cyan-400" />
            <span className="hidden xl:inline">Templates</span>
            <ChevronDown size={11} className="text-[#94a3b8]" />
          </button>

          {showTemplateMenu && (
            <div className="absolute left-0 mt-2 w-72 rounded-2xl bg-[#0c121e]/95 backdrop-blur-2xl border border-white/[0.1] shadow-2xl p-1.5 z-50 animate-in fade-in slide-in-from-top-2">
              <div className="px-2.5 py-1.5 text-[10px] font-mono text-[#94a3b8] uppercase tracking-wider border-b border-white/[0.06] mb-1 flex items-center justify-between">
                <span>Starter Templates</span>
                <span className="text-[9px] text-cyan-400 font-sans">C++20</span>
              </div>
              <div className="space-y-1">
                {CPP_TEMPLATES.map((tmpl) => (
                  <button
                    key={tmpl.id}
                    type="button"
                    onClick={() => {
                      onSelectTemplate(tmpl.code, tmpl.name);
                      setShowTemplateMenu(false);
                    }}
                    className="w-full text-left p-2 rounded-xl hover:bg-white/[0.06] transition flex flex-col gap-0.5 group"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-white group-hover:text-cyan-300 transition">
                        {tmpl.name}
                      </span>
                      <span className="text-[9px] px-1.5 py-0.2 rounded bg-white/[0.04] text-[#94a3b8] font-mono">
                        {tmpl.category}
                      </span>
                    </div>
                    <span className="text-[10px] text-[#94a3b8] line-clamp-1">
                      {tmpl.description}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 2. CENTER ZONE: Clean Tactile Compile & Run + Visualize */}
      <div className="flex items-center gap-2">
        {/* Primary Compile & Run Button */}
        <div className="relative group">
          <button
            onClick={() => onRun()}
            disabled={isRunning || !activeCode}
            className="relative flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-medium text-xs transition shadow-sm border border-cyan-500/30 disabled:opacity-50 cursor-pointer active:scale-95"
            title="Compile &amp; Run C++ Program (Ctrl+Enter)"
          >
            {isRunning ? (
              <span className="w-3.5 h-3.5 rounded-full border-2 border-white border-t-transparent animate-spin" />
            ) : (
              <Play size={13} fill="currentColor" />
            )}
            <span>Run</span>
            <kbd className="hidden sm:inline-block text-[9px] font-mono bg-white/20 px-1 rounded ml-0.5">Ctrl+↵</kbd>
          </button>
        </div>

        {/* Step Debug / Visualize Execution Button */}
        <button
          onClick={onStepDebug}
          disabled={isRunning || !activeCode}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] text-white/90 text-xs font-medium transition border border-white/[0.08] disabled:opacity-50"
          title="Visualize step-by-step memory, variable changes, and call stack"
        >
          <Layers size={13} className="text-purple-400" />
          <span className="hidden sm:inline">Visualize</span>
        </button>

        {/* Engine Toggle Pill */}
        <div className="flex items-center p-0.5 rounded-xl bg-black/50 border border-white/[0.08] text-[11px]">
          <button
            onClick={() => onToggleEngine('introspective')}
            className={`px-2 py-0.8 rounded-lg font-medium transition ${
              engine === 'introspective'
                ? 'bg-purple-600/30 text-purple-200 border border-purple-400/40 shadow-sm'
                : 'text-[#94a3b8] hover:text-white'
            }`}
            title="Introspective Virtual Machine with memory tracing & step debugging"
          >
            VM
          </button>
          <button
            onClick={() => onToggleEngine('native')}
            className={`px-2 py-0.8 rounded-lg font-medium transition ${
              engine === 'native'
                ? 'bg-cyan-600/30 text-cyan-200 border border-cyan-400/40 shadow-sm'
                : 'text-[#94a3b8] hover:text-white'
            }`}
            title="Native g++ compilation runner"
          >
            g++
          </button>
        </div>

        {/* Single File (Active Tab) vs Multi-File Project Scope Toggle */}
        {onToggleBuildMode && (
          <div className="flex items-center p-0.5 rounded-xl bg-black/50 border border-white/[0.08] text-[11px]" role="group" aria-label="C++ Build Scope">
            <button
              type="button"
              onClick={() => onToggleBuildMode('single')}
              className={`flex items-center gap-1 px-2 py-0.8 rounded-lg font-medium transition ${
                buildMode === 'single'
                  ? 'bg-cyan-600/30 text-cyan-200 border border-cyan-400/40 shadow-sm'
                  : 'text-[#94a3b8] hover:text-white'
              }`}
              title={`Single File (Active Tab: ${activeFileId || 'main.cpp'}): Compile only the currently viewed file`}
            >
              <FileCode size={11} className="shrink-0" />
              <span className="hidden md:inline">Single</span>
            </button>
            <button
              type="button"
              onClick={() => onToggleBuildMode('multi')}
              className={`flex items-center gap-1 px-2 py-0.8 rounded-lg font-medium transition ${
                buildMode === 'multi'
                  ? 'bg-purple-600/30 text-purple-200 border border-purple-400/40 shadow-sm'
                  : 'text-[#94a3b8] hover:text-white'
              }`}
              title="Multi-File Project: Link all workspace C++ files together"
            >
              <FolderGit2 size={11} className="shrink-0" />
              <span className="hidden md:inline">Multi</span>
            </button>
          </div>
        )}
      </div>

      {/* 3. RIGHT ZONE: Consolidated Telemetry Popover + Share + Download + Settings */}
      <div className="flex items-center gap-1.5 shrink-0">
        {/* Consolidated Telemetry Pill (FPS / Voice / Bridge / Gateway) */}
        <div className="relative" ref={telemetryRef}>
          <button
            type="button"
            onClick={() => setShowTelemetryPopover(!showTelemetryPopover)}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.08] text-[11px] font-mono text-[#94a3b8] hover:text-white transition"
            title="System &amp; Gateway Telemetry"
          >
            <Activity size={12} className={fps >= 45 ? 'text-emerald-400' : 'text-amber-400'} />
            <span className="hidden xl:inline">{fps} FPS</span>
            {isLiveVoiceActive && <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />}
            {isRemoteControlGranted && <span className="w-1.5 h-1.5 rounded-full bg-purple-400 animate-pulse" />}
          </button>

          {showTelemetryPopover && (
            <div className="absolute right-0 mt-2 w-64 rounded-2xl bg-[#0c121e]/95 backdrop-blur-2xl border border-white/[0.1] shadow-2xl p-3 z-50 text-xs space-y-2.5 animate-in fade-in slide-in-from-top-2">
              <div className="text-[10px] font-mono text-[#94a3b8] uppercase tracking-wider border-b border-white/[0.06] pb-1.5 flex items-center justify-between">
                <span>System Telemetry</span>
                <span className="text-cyan-400">{fps} FPS</span>
              </div>

              {/* WebSocket Gateway */}
              <div className="flex items-center justify-between">
                <span className="text-[#94a3b8] flex items-center gap-1.5">
                  {wsStatus === 'connected' ? (
                    <Wifi size={13} className="text-emerald-400" />
                  ) : (
                    <WifiOff size={13} className="text-red-400" />
                  )}
                  Gateway WebSocket
                </span>
                <span className={`font-mono text-[10px] uppercase ${wsStatus === 'connected' ? 'text-emerald-400' : 'text-red-400'}`}>
                  {wsStatus}
                </span>
              </div>

              {/* Gemini Live Voice */}
              <div className="flex items-center justify-between pt-1 border-t border-white/[0.04]">
                <span className="text-[#94a3b8] flex items-center gap-1.5">
                  <Radio size={13} className={isLiveVoiceActive ? 'text-cyan-400 animate-pulse' : 'text-[#64748b]'} />
                  Gemini Live Voice
                </span>
                <button
                  type="button"
                  onClick={onToggleLiveVoice}
                  className={`px-2 py-0.5 rounded-lg font-mono text-[10px] border transition ${
                    isLiveVoiceActive
                      ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/40'
                      : 'bg-white/[0.04] text-[#94a3b8] border-white/[0.06] hover:text-white'
                  }`}
                >
                  {isLiveVoiceActive ? 'Active' : 'Off'}
                </button>
              </div>

              {/* Remote Control Takeover (Admin Only) */}
              {isAdmin && (
                <div className="flex items-center justify-between pt-1 border-t border-white/[0.04]">
                  <span className="text-[#94a3b8] flex items-center gap-1.5">
                    <Bot size={13} className={isRemoteControlGranted ? 'text-purple-400 animate-pulse' : 'text-[#64748b]'} />
                    Remote Takeover
                  </span>
                  <button
                    type="button"
                    onClick={onToggleRemoteControl}
                    className={`px-2 py-0.5 rounded-lg font-mono text-[10px] border transition ${
                      isRemoteControlGranted
                        ? 'bg-purple-500/20 text-purple-300 border-purple-400/40'
                        : 'bg-white/[0.04] text-[#94a3b8] border-white/[0.06] hover:text-white'
                    }`}
                  >
                    {isRemoteControlGranted ? 'Granted' : 'Off'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Share Code (Render Free Tier hash) */}
        <button
          onClick={onShareCode}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] text-[#cbd5e1] hover:text-white text-xs font-medium transition border border-white/[0.08]"
          title="Generate instant share link (URL hash, 0 database)"
        >
          <Share2 size={12} className="text-cyan-400" />
          <span className="hidden lg:inline text-[11px]">Share</span>
        </button>

        {/* Download .cpp Source */}
        <button
          onClick={onExportFile}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] text-[#cbd5e1] hover:text-white text-xs font-medium transition border border-white/[0.08]"
          title="Download active source file (.cpp)"
        >
          <Download size={12} className="text-emerald-400" />
          <span className="hidden lg:inline text-[11px]">Export</span>
        </button>

        {/* Zen Mode Toggle */}
        <button
          onClick={onToggleZenMode}
          title={zenMode ? 'Exit Zen Mode (Ctrl+\\)' : 'Zen Focus Mode (Ctrl+\\)'}
          className={`p-1.5 rounded-xl transition ${
            zenMode
              ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-400/40'
              : 'hover:bg-white/[0.08] text-[#94a3b8] hover:text-white'
          }`}
        >
          {zenMode ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
        </button>

        {/* Settings Button with Tier & Key Health Badge */}
        <button
          onClick={onOpenSettings}
          className="flex items-center gap-1.5 p-1 px-2 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.08] text-[#cbd5e1] hover:text-white transition"
          title="Open AI Hardware Vault &amp; Multi-Model Engine Settings"
        >
          <SettingsIcon size={13} className="text-[#94a3b8]" />
          <div className="hidden sm:flex items-center gap-1">
            {renderTierBadge()}
            {keyCount > 1 && (
              <span className="text-[9px] font-mono px-1 rounded bg-white/[0.06] text-[#cbd5e1]">
                {keyCount} keys
              </span>
            )}
          </div>
        </button>
      </div>
    </header>
  );
};
