import { Video } from "lucide-react";

// Facts about the software, true for every install (no usage numbers)
const brandFacts = [
  { value: "Open source", label: "MIT license" },
  { value: "Self-hosted", label: "On your server" },
  { value: "Your storage", label: "Google Drive or S3" },
];

export function LoginBranding() {
  return (
    <div className="hidden lg:flex lg:w-1/2 gradient-hero relative overflow-hidden">
      <div className="absolute top-20 left-10 w-72 h-72 bg-white/5 rounded-full" />
      <div className="absolute bottom-20 right-10 w-96 h-96 bg-white/5 rounded-full" />
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-48 h-48 bg-white/5 rounded-full" />

      <div className="relative flex flex-col justify-center px-16 z-10">
        <div className="flex items-center gap-3 mb-10">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/20 backdrop-blur-sm">
            <Video className="h-6 w-6 text-white" />
          </div>
          <span className="text-2xl font-bold text-white tracking-tight">
            ScreenDock
          </span>
        </div>
        <h1 className="text-4xl font-bold text-white leading-tight max-w-md">
          Record, share, and collaborate with video
        </h1>
        <p className="mt-4 text-lg text-violet-200 max-w-md leading-relaxed">
          The modern way to communicate asynchronously. Screen recordings,
          camera videos, and instant sharing for your team.
        </p>
        <div className="mt-10 flex flex-wrap items-center gap-x-5 gap-y-3">
          {brandFacts.map((fact, index) => (
            <div key={fact.label} className="flex items-center gap-5">
              <div>
                <p className="text-lg font-bold text-white">{fact.value}</p>
                <p className="text-sm text-violet-300">{fact.label}</p>
              </div>
              {index < brandFacts.length - 1 && (
                <div className="h-8 w-px bg-white/20" />
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
