import React, { useState, useEffect } from "react";
import {
  X,
  AlertTriangle,
  Sparkles,
  Plus,
  BookOpen,
  CheckCircle2,
  HelpCircle,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Textarea } from "@/components/ui/Textarea";
import { Select } from "@/components/ui/Select";
import { problemsApi, type ProblemInput } from "@/api/problems";
import { useCreateCustomProblem } from "@/hooks/useProblemsAndAllocation";
import { cn } from "@/lib/utils";

export interface CreateCustomProblemModalProps {
  hackathonId?: string;
  isOpen: boolean;
  onClose: () => void;
  onCreated?: (problem: any) => void;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
}

export function CreateCustomProblemModal({
  hackathonId,
  isOpen,
  onClose,
  onCreated,
  toast,
}: CreateCustomProblemModalProps) {
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [description, setDescription] = useState("");
  const [domain, setDomain] = useState("Artificial Intelligence and Machine Learning");
  const [difficulty, setDifficulty] = useState<"easy" | "medium" | "hard">("medium");
  const [requiredSkills, setRequiredSkills] = useState("");
  const [constraints, setConstraints] = useState("");
  const [expectedOutcome, setExpectedOutcome] = useState("");
  const [submitForLibrary, setSubmitForLibrary] = useState(false);
  const [capacity, setCapacity] = useState("");

  const [duplicateWarning, setDuplicateWarning] = useState<any>(null);
  const [checkingDuplicate, setCheckingDuplicate] = useState(false);

  const createMut = useCreateCustomProblem(hackathonId);

  // Debounced duplicate detection
  useEffect(() => {
    if (!title.trim() || title.length < 4) {
      setDuplicateWarning(null);
      return;
    }

    const timer = setTimeout(async () => {
      setCheckingDuplicate(true);
      try {
        const res = await problemsApi.checkDuplicate(title.trim(), hackathonId);
        if (res.exists || (res.similarMatches && res.similarMatches.length > 0)) {
          setDuplicateWarning(res);
        } else {
          setDuplicateWarning(null);
        }
      } catch (err) {
        console.warn("Duplicate check failed:", err);
      } finally {
        setCheckingDuplicate(false);
      }
    }, 400);

    return () => clearTimeout(timer);
  }, [title, hackathonId]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      return toast("Problem title is required", "error");
    }
    if (!description.trim()) {
      return toast("Detailed problem statement is required", "error");
    }

    try {
      const skillsArray = requiredSkills
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      const payload: ProblemInput = {
        title: title.trim(),
        summary: summary.trim() || title.trim().slice(0, 120),
        description: description.trim(),
        domain,
        difficulty,
        requiredSkills: skillsArray,
        tags: skillsArray,
        constraints: constraints.trim(),
        expectedOutcome: expectedOutcome.trim(),
        capacity: capacity ? Number(capacity) : null,
        hackathonId,
        submitForLibrary,
      };

      const res = await createMut.mutateAsync(payload);
      toast(
        submitForLibrary
          ? "Custom problem created and submitted for global library review!"
          : "Custom problem added to hackathon problem bank.",
        "success"
      );

      if (onCreated) onCreated(res.problem);
      onClose();
    } catch (err: any) {
      toast(err?.response?.data?.message || err.message || "Failed to create problem", "error");
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
      <div
        className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white rounded-2xl border-2 border-[var(--hackhub-ink)] shadow-[6px_6px_0_var(--hackhub-ink)] p-5 sm:p-6 text-left"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-gray-100">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl border border-[var(--hackhub-ink)] bg-[#FFF5F2] flex items-center justify-center text-[#FF4D26]">
              <Plus className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-gray-900 font-[var(--font-display)]">
                Create Custom Problem Statement
              </h3>
              <p className="text-xs text-gray-500">
                Design a custom challenge for your hackathon or contribute to the library.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg border hover:bg-gray-100 text-gray-500"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {/* Duplicate Title Warning Banner */}
          {duplicateWarning && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900 flex items-start gap-2.5">
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">
                  {duplicateWarning.exactMatch
                    ? "Similar or identical problem already exists!"
                    : "Potentially related problems found in library:"}
                </p>
                <div className="mt-1 space-y-0.5 text-amber-800">
                  {duplicateWarning.hackathonMatch && (
                    <p>• In this hackathon: "{duplicateWarning.hackathonMatch.title}" ({duplicateWarning.hackathonMatch.code})</p>
                  )}
                  {duplicateWarning.libraryMatch && (
                    <p>• In Global Library: "{duplicateWarning.libraryMatch.title}" ({duplicateWarning.libraryMatch.code})</p>
                  )}
                  {duplicateWarning.similarMatches?.map((s: any, idx: number) => (
                    <p key={idx}>• Related preset: "{s.title}" ({s.domain})</p>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Title */}
          <div>
            <Label className="text-xs font-bold text-gray-700">Problem Title *</Label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Decentralized Solar Microgrid Energy Trading Engine"
              required
              className="mt-1 text-xs rounded-xl"
            />
          </div>

          {/* Short Summary */}
          <div>
            <Label className="text-xs font-bold text-gray-700">Short Summary</Label>
            <Input
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="Brief 1-2 sentence overview shown on preview cards"
              className="mt-1 text-xs rounded-xl"
            />
          </div>

          {/* Domain & Difficulty */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label className="text-xs font-bold text-gray-700">Domain Category *</Label>
              <Select
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                className="mt-1 text-xs rounded-xl"
              >
                <option value="Artificial Intelligence and Machine Learning">Artificial Intelligence and Machine Learning</option>
                <option value="Web and Mobile Development">Web and Mobile Development</option>
                <option value="Cybersecurity">Cybersecurity</option>
                <option value="Healthcare and MedTech">Healthcare and MedTech</option>
                <option value="FinTech">FinTech</option>
                <option value="Agriculture and Sustainability">Agriculture and Sustainability</option>
                <option value="Smart Cities and IoT">Smart Cities and IoT</option>
                <option value="Education and Accessibility">Education and Accessibility</option>
                <option value="Blockchain and Web3">Blockchain and Web3</option>
                <option value="Open Innovation and Other">Open Innovation and Other</option>
              </Select>
            </div>

            <div>
              <Label className="text-xs font-bold text-gray-700">Difficulty Level *</Label>
              <Select
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value as any)}
                className="mt-1 text-xs rounded-xl"
              >
                <option value="easy">Easy (Beginner friendly)</option>
                <option value="medium">Medium (Standard hackathon)</option>
                <option value="hard">Hard (Advanced / Research)</option>
              </Select>
            </div>
          </div>

          {/* Detailed Problem Statement */}
          <div>
            <Label className="text-xs font-bold text-gray-700">Detailed Problem Statement *</Label>
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Provide a comprehensive technical description, background context, and the core challenge participants need to solve..."
              rows={4}
              required
              className="mt-1 text-xs rounded-xl"
            />
          </div>

          {/* Required Skills & Capacity */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label className="text-xs font-bold text-gray-700">Required Skills (Comma separated)</Label>
              <Input
                value={requiredSkills}
                onChange={(e) => setRequiredSkills(e.target.value)}
                placeholder="e.g. PyTorch, React, WebSockets, Docker"
                className="mt-1 text-xs rounded-xl"
              />
            </div>

            <div>
              <Label className="text-xs font-bold text-gray-700">Team Capacity (Optional)</Label>
              <Input
                type="number"
                min={1}
                value={capacity}
                onChange={(e) => setCapacity(e.target.value)}
                placeholder="Leave blank for unlimited"
                className="mt-1 text-xs rounded-xl"
              />
            </div>
          </div>

          {/* Constraints & Deliverables */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label className="text-xs font-bold text-gray-700">Constraints & Assumptions</Label>
              <Input
                value={constraints}
                onChange={(e) => setConstraints(e.target.value)}
                placeholder="e.g. Sub-second latency, zero cloud storage"
                className="mt-1 text-xs rounded-xl"
              />
            </div>

            <div>
              <Label className="text-xs font-bold text-gray-700">Expected Deliverables</Label>
              <Input
                value={expectedOutcome}
                onChange={(e) => setExpectedOutcome(e.target.value)}
                placeholder="e.g. Working web app, GitHub repo with README"
                className="mt-1 text-xs rounded-xl"
              />
            </div>
          </div>

          {/* Global Library Submission Toggle */}
          <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3 flex items-start gap-3">
            <input
              type="checkbox"
              id="submitForLibrary"
              checked={submitForLibrary}
              onChange={(e) => setSubmitForLibrary(e.target.checked)}
              className="mt-0.5 rounded text-[#FF4D26] focus:ring-[#FF4D26]"
            />
            <label htmlFor="submitForLibrary" className="text-xs cursor-pointer">
              <span className="font-bold text-blue-900 block">Submit for Global Problem Library Review</span>
              <span className="text-blue-700 text-[11px]">
                Make this problem available across HackHub after platform administrator review and approval.
              </span>
            </label>
          </div>

          {/* Actions */}
          <div className="pt-3 border-t flex items-center justify-end gap-3">
            <Button type="button" variant="outline" size="sm" onClick={onClose} className="text-xs">
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              loading={createMut.isPending}
              className="bg-[#FF4D26] hover:bg-[#e03a14] text-white text-xs font-bold rounded-xl"
            >
              <Plus className="h-3.5 w-3.5 mr-1" /> Save Problem
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
