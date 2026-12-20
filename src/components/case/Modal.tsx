import { motion } from "motion/react";

export function Modal({
  titleId,
  onDismiss,
  children,
  wide = false,
}: {
  titleId: string;
  onDismiss?: () => void;
  children: React.ReactNode;
  wide?: boolean;
}) {
  const hidden = { opacity: 0, scale: 0.97, y: 8 };
  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onDismiss?.();
      }}
    >
      <motion.div
        initial={hidden}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={hidden}
        transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
        className={`max-h-[92dvh] w-full overflow-y-auto overscroll-contain rounded-t-3xl bg-white p-5 sm:rounded-3xl sm:p-6 ${wide ? "max-w-lg" : "max-w-md"}`}
      >
        {children}
      </motion.div>
    </motion.div>
  );
}
