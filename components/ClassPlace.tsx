import { onlineLink } from "@/lib/class-details";

// Where a class takes place: the room, a "Join online" link, or a note that the link comes with booking.
export function ClassPlace({ location, isOnline, className = "" }: { location: string | null | undefined; isOnline?: boolean; className?: string }) {
  const link = onlineLink(location);
  if (link) {
    return (
      <p className={className}>
        Online ·{" "}
        <a href={link} target="_blank" rel="noopener noreferrer" className="font-semibold text-primary underline underline-offset-2">
          Join online
        </a>
      </p>
    );
  }
  if (isOnline) return <p className={className}>Online · you get the link when you book</p>;
  if (!location) return null;
  return <p className={`break-words ${className}`}>Where: {location}</p>;
}
