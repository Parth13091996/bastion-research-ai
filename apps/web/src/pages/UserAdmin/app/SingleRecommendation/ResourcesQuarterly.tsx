import Modal from "@/components/core/Modal";
import { Button } from "@/components/ui/button";
import { videoUrlWithEmbed } from "@/utils";
import { format } from "date-fns";
import { Check, ClipboardList, Copy, FileText, Lock, Video } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
const ResourcesQuarterly = ({ stock, setSelectedUpdate }) => {
  const [videoModalOpen, setVideoModalOpen] = useState(false);
  const [copiedPassword, setCopiedPassword] = useState(false);
  // Sort quarterly updates from latest to oldest by date
  const quarterlyUpdates = Array.isArray(stock?.quarterly_update)
    ? [...stock.quarterly_update]
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
      .map((item: any, idx: number) => ({
        id: idx,
        date: format(new Date(item.date), "d MMM, yyyy"),
        heading: item.title,
        preview: item.description,
        hasPdf: !!item.pdf_url,
        pdf_url: item.pdf_url,
      }))
    : [];

  const businessNoteAvailable = !!stock?.business_note;
  const quickBiteAvailable = !!stock?.quick_bite;
  const videoAvailable = !!stock?.video;
  const exitRationaleAvailable = !!stock?.exit_rationale;
  return (
    <div className="space-y-6">
      {/* Resources */}
      <div className="bg-white rounded-xl shadow-sm p-6">
        <h3 className="text-lg font-semibold text-gray-900 mb-4">Resources</h3>
        <div className="space-y-3">
          {/* Dynamically show 'Read Business Understanding Note' only if available */}
          {businessNoteAvailable && (
            <Link
              to="/user/app/pdf-viewer"
              state={{ url: stock.business_note }}
              className="w-full flex justify-center sm:items-center items-start gap-2 bg-blue-50 hover:bg-blue-100 text-blue-700 sm:px-6 px-4 py-4 rounded-lg font-semibold shadow-sm"
            >
              <FileText size={18} className="hidden md:inline" />
              {/* Mobile (28px) */}
              <FileText size={28} className="inline md:hidden" />
              Read Business Understanding Note
            </Link>
          )}
          {/* Secondary Resources */}
          <div className="grid grid-cols-3 gap-3">
            {/* Quick Bite */}
            {quickBiteAvailable && (
              <Link
                to="/user/app/pdf-viewer"
                state={{ url: stock.quick_bite }}
                className="flex items-center justify-center gap-1 bg-purple-50 hover:bg-purple-100 text-purple-700 px-3 py-2 rounded-lg text-xs font-medium shadow-sm transition"
              >
                <FileText size={16} />
                Quick Bite
              </Link>
            )}
            {/* Watch Video */}
            {videoAvailable && (
              <button
                type="button"
                onClick={() => setVideoModalOpen(true)}
                className="flex items-center justify-center gap-1 bg-red-50 hover:bg-red-100 text-red-700 px-3 py-2 rounded-lg text-xs font-medium shadow-sm transition cursor-pointer"
              >
                <Video size={16} />
                Watch Video
              </button>
            )}
            {/* Exit Rationale */}
            {exitRationaleAvailable && (
              <Link
                to="/user/app/pdf-viewer"
                state={{ url: stock.exit_rationale }}
                className="flex items-center justify-center gap-1 bg-orange-50 hover:bg-orange-100 text-orange-700 px-3 py-2 rounded-lg text-xs font-medium shadow-sm transition"
              >
                <FileText size={16} />
                Exit Rationale
              </Link>
            )}
          </div>
          {/* Show fallback if none of the dynamic resources exist */}
          {!businessNoteAvailable &&
            !quickBiteAvailable &&
            !videoAvailable &&
            !exitRationaleAvailable && (
              <div className="text-sm text-gray-400 text-center py-6">
                No resources available for this stock.
              </div>
            )}
        </div>
      </div>

      {/* Quarterly Updates */}
      <div className="bg-white rounded-xl shadow-sm p-6">
        <div className="flex items-center gap-2 mb-4">
          <ClipboardList className="w-5 h-5 md:w-6 md:h-6 text-blue-600" />
          <h3 className="text-lg font-semibold text-gray-900">
            Quarterly Updates
          </h3>
        </div>
        <div className="space-y-3 max-h-64 overflow-y-auto pr-2">
          {quarterlyUpdates.length === 0 && (
            <div className="text-gray-400 text-center py-6 text-sm">
              No quarterly updates yet.
            </div>
          )}
          {quarterlyUpdates.map((u) => (
            <div
              key={u.id}
              onClick={() =>
                setSelectedUpdate({ ...u, updateType: "quarterly" })
              }
              className="p-4 bg-gray-50 hover:bg-gray-100 rounded-lg cursor-pointer border border-gray-200 shadow-sm transition-all"
            >
              <div className="flex justify-between items-center mb-2">
                <span className="bg-blue-100 text-blue-700 text-xs px-2 py-0.5 rounded-full">
                  {u.date}
                </span>
                {u.hasPdf && <FileText size={14} className="text-gray-400" />}
              </div>
              <h4 className="font-semibold text-gray-900 mb-1 text-sm">
                {u.heading}
              </h4>
              <p className="text-xs text-gray-600 line-clamp-2">{u.preview}</p>
            </div>
          ))}
        </div>
      </div>
      {/* Video Popup Modal */}
      <Modal
        open={videoModalOpen}
        onOpenChange={setVideoModalOpen}
        title={stock?.name ? `${stock.name} — Video` : "Watch Video"}
        className="sm:max-w-4xl"
      >
        {videoAvailable && (
          <div className="space-y-3">
            {typeof stock?.video_password === "string" &&
              stock.video_password.trim() && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
                  <div className="flex items-center gap-2">
                    <Lock className="h-4 w-4 text-amber-700 shrink-0" />
                    <span>
                      Recommendation Password:{" "}
                      <code className="rounded bg-amber-100 px-2 py-0.5 font-mono font-semibold text-amber-950">
                        {stock.video_password.trim()}
                      </code>
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(
                          stock.video_password.trim()
                        );
                        setCopiedPassword(true);
                        toast.success("Password copied to clipboard");
                        setTimeout(() => setCopiedPassword(false), 2000);
                      } catch {
                        toast.error("Failed to copy password");
                      }
                    }}
                    className="h-7 border-amber-300 bg-white text-amber-900 hover:bg-amber-100"
                  >
                    {copiedPassword ? (
                      <>
                        <Check className="mr-1.5 h-3.5 w-3.5 text-green-600" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="mr-1.5 h-3.5 w-3.5" />
                        Copy Password
                      </>
                    )}
                  </Button>
                </div>
              )}
            <div className="aspect-video w-full rounded-lg overflow-hidden bg-black">
              <iframe
                src={
                  String(stock.video).includes("/api/research-assets/")
                    ? stock.video
                    : videoUrlWithEmbed(stock.video)
                }
                className="w-full h-full"
                allow="fullscreen; picture-in-picture"
                allowFullScreen
                title={stock?.name ? `${stock.name} Video` : "Recommendation Video"}
              />
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

export default ResourcesQuarterly;
