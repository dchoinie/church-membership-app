"use client";

import { useEffect, useState } from "react";
import { format } from "date-fns";
import { Loader2 } from "lucide-react";
import { apiFetch } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const REASONS = [
  { value: "transfer", label: "Transfer" },
  { value: "moved_no_transfer", label: "Moved (No Transfer)" },
  { value: "death", label: "Death" },
  { value: "inactivity", label: "Inactivity" },
  { value: "removed_by_request", label: "Removed by Request" },
  { value: "released", label: "Released" },
  { value: "excommunication", label: "Excommunication" },
  { value: "other", label: "Other" },
];

interface RemoveMemberDialogProps {
  member: { id: string; firstName: string; lastName: string; participation?: string | null } | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRemoved: () => void;
}

/**
 * Marks a member as removed from membership. Member records are never deleted, because their
 * giving and attendance history has to be kept.
 */
export function RemoveMemberDialog({ member, open, onOpenChange, onRemoved }: RemoveMemberDialogProps) {
  const [reason, setReason] = useState("");
  const [date, setDate] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isDeceased = member?.participation === "deceased";

  useEffect(() => {
    if (open) {
      setReason(isDeceased ? "death" : "");
      setDate(format(new Date(), "yyyy-MM-dd"));
      setError(null);
    }
  }, [open, isDeceased]);

  const handleRemove = async () => {
    if (!member) return;

    setIsSaving(true);
    setError(null);
    try {
      const response = await apiFetch(`/api/members/${member.id}`, {
        method: "PUT",
        body: JSON.stringify({
          participation: reason === "death" || isDeceased ? "deceased" : "inactive",
          removedBy: reason,
          dateRemoved: date,
        }),
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || "Failed to remove member");
      }

      onOpenChange(false);
      onRemoved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove member");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            Remove {member ? `${member.firstName} ${member.lastName}` : "member"} from membership
          </DialogTitle>
          <DialogDescription>
            Their record, giving and attendance history are kept. They&apos;ll be marked{" "}
            {reason === "death" || isDeceased ? "deceased" : "inactive"} and counted as removed in
            membership reports. You can undo this by editing the member.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="remove-reason">Reason</Label>
            <Select value={reason} onValueChange={setReason}>
              <SelectTrigger id="remove-reason">
                <SelectValue placeholder="Select a reason" />
              </SelectTrigger>
              <SelectContent>
                {REASONS.map((r) => (
                  <SelectItem key={r.value} value={r.value}>
                    {r.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="remove-date">Date Removed</Label>
            <Input
              id="remove-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={isSaving}
            className="cursor-pointer"
          >
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={handleRemove}
            disabled={isSaving || !reason || !date}
            className="cursor-pointer"
          >
            {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Remove from Membership
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
