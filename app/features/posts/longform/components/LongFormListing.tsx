import { useQueryClient } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useState, useEffect, useMemo, useRef, type Key } from "react";
import { useFetcher } from "react-router";

import { longFormPostToCombinedContent } from "~/features/posts/combined";
import {
  CONTENT_LIST_CARD_GAP_PX,
  CONTENT_MOBILE_BREAKPOINT_PX,
} from "~/features/posts/components/constants";
import { dashboardKeys } from "~/features/posts/hooks/useDashboardQuery";
import { draftsKeys } from "~/features/posts/hooks/useDraftsQuery";
import { scheduledPostsKeys } from "~/features/posts/scheduling/hooks/useScheduledPostsQuery";
import type { LongFormPostType } from "~/features/posts/server";
import type { PostFetcher, LongFormPostData } from "~/features/posts/types";
import { useFormattedDate } from "~/lib/hooks/useFormattedDate";
import { useIsMobile } from "~/lib/hooks/useIsMobile";
import { getNostrClientUrlsFromUser } from "~/lib/nostr-client-urls";
import { skipInfiniteQueries } from "~/lib/query/is-infinite-query-data";
import { useOptionalQueryScope } from "~/lib/query/QueryProvider";
import { QUERY_SESSION_HEADER } from "~/lib/query/session-query-header";
import { useOptionalUser } from "~/lib/remix-utils";

import { useLongFormListingState } from "../hooks/useLongFormListingState";
import {
  formatDateCell,
  getReadingTime,
  getStatusBadge,
} from "../utils/longform-listing-format.utils";
import {
  getDefaultSortKey,
  getFetcherFormData,
} from "../utils/longform-listing-utils";

import { LongFormBulkActionsBar } from "./LongFormBulkActionsBar";
import { LongFormCardListMobile } from "./LongFormCardListMobile";
import { LongFormTableDesktop } from "./LongFormTableDesktop";

interface LongFormListingProps {
  posts: Array<LongFormPostType | LongFormPostData>;
  type: "draft" | "scheduled" | "published";
  onPostSelect?: (post: LongFormPostType | LongFormPostData) => void;
  /** Drafts tab: open longform editor instead of details modal */
  onResumeDraft?: (post: LongFormPostType | LongFormPostData) => void;
  searchTerm?: string;
  onSearchChange?: (term: string) => void;
  userTimezone?: string;
  userTimeFormat?: "12h" | "24h";
  longformRepostFetcher?: PostFetcher;
  longformQuoteFetcher?: PostFetcher;
  onEditPost?: (post: LongFormPostType | LongFormPostData) => void;
  onReschedulePost?: (post: LongFormPostType | LongFormPostData) => void;
  prefetchSentinelRef?: React.Ref<HTMLDivElement | null>;
  sentinelRef?: React.Ref<HTMLDivElement | null>;
  isFetchingNextPage?: boolean;
  onScrollContainerReady?: (el: HTMLDivElement | null) => void;
}

export default function LongFormListing({
  posts,
  type,
  onPostSelect,
  onResumeDraft,
  searchTerm = "",
  onSearchChange: _onSearchChange,
  userTimezone = "UTC",
  userTimeFormat = "12h",
  longformRepostFetcher,
  longformQuoteFetcher,
  onEditPost,
  onReschedulePost,
  prefetchSentinelRef,
  sentinelRef,
  isFetchingNextPage = false,
  onScrollContainerReady,
}: LongFormListingProps) {
  const { dateLocale } = useFormattedDate();
  const mobileScrollContainerRef = useRef<HTMLDivElement | null>(null);
  const isMobile = useIsMobile(CONTENT_MOBILE_BREAKPOINT_PX);
  const useDedicatedScroll =
    isMobile && (sentinelRef != null || onScrollContainerReady != null);

  const {
    sortConfig,
    setSortConfig,
    requestSort,
    filteredPosts,
    selectedPosts,
    setSelectedPosts,
    clearSelection,
    togglePostSelection,
    toggleSelectAll,
    countdowns,
  } = useLongFormListingState({
    posts,
    type,
    searchTerm,
    userTimezone,
  });

  const user = useOptionalUser();
  const nostrUrls = useMemo(() => getNostrClientUrlsFromUser(user), [user]);
  const legacyDeleteFetcher = useFetcher<{
    success?: boolean;
    moved?: boolean;
  }>();
  const queryScope = useOptionalQueryScope();
  const deleteSession = type === "published" ? queryScope?.session : undefined;
  const deleteFetcher = {
    ...legacyDeleteFetcher,
    submit: ((target, options) => {
      if (target instanceof FormData && deleteSession)
        target.set(QUERY_SESSION_HEADER, deleteSession);
      return legacyDeleteFetcher.submit(target, options);
    }) as typeof legacyDeleteFetcher.submit,
  };
  interface BulkDeleteFetcherData {
    success?: boolean;
  }
  const bulkDeleteFetcher = useFetcher<BulkDeleteFetcherData>();
  const queryClient = useQueryClient();

  // Invalidate when delete or move-to-draft succeeds (scheduled tab) or when deleting a draft (drafts tab)
  useEffect(() => {
    if (deleteFetcher.state === "idle" && deleteFetcher.data) {
      const data = deleteFetcher.data;

      if ("success" in data && data.success) {
        void queryClient.invalidateQueries({
          queryKey: scheduledPostsKeys.all,
          predicate: skipInfiniteQueries,
        });
        void queryClient.invalidateQueries({
          queryKey: dashboardKeys.all,
          predicate: skipInfiniteQueries,
        });

        if (type === "draft" || ("moved" in data && data.moved)) {
          void queryClient.invalidateQueries({ queryKey: draftsKeys.all });
        }
      }
    }
  }, [deleteFetcher.state, deleteFetcher.data, queryClient, type]);

  const combinedContent = useMemo(
    () =>
      filteredPosts.map((post) =>
        longFormPostToCombinedContent(post as LongFormPostData)
      ),
    [filteredPosts]
  );

  const rowVirtualizer = useVirtualizer({
    count: combinedContent.length,
    getScrollElement: () =>
      useDedicatedScroll && mobileScrollContainerRef.current
        ? mobileScrollContainerRef.current
        : typeof document !== "undefined"
          ? document.documentElement
          : null,
    estimateSize: () => 98 + CONTENT_LIST_CARD_GAP_PX,
    overscan: 3,
    getItemKey: (index) => combinedContent[index]?.id ?? String(index),
  });
  const virtualItems = rowVirtualizer.getVirtualItems();
  const [openMenuRowKey, setOpenMenuRowKey] = useState<Key | null>(null);

  useEffect(() => {
    if (bulkDeleteFetcher.data?.success) {
      setSelectedPosts(new Set());
    }
  }, [bulkDeleteFetcher.data, setSelectedPosts]);

  const handleBulkDelete = () => {
    if (selectedPosts.size === 0) return;

    const formData = new FormData();
    formData.append("_action", "bulkDeleteLongForm");
    if (deleteSession) formData.set(QUERY_SESSION_HEADER, deleteSession);
    formData.append("postIds", JSON.stringify(Array.from(selectedPosts)));

    void bulkDeleteFetcher.submit(formData, { method: "post" });
  };

  const handleOpenPost = (post: LongFormPostType | LongFormPostData) => {
    if (type === "draft" && onResumeDraft) {
      onResumeDraft(post);
      return;
    }
    onPostSelect?.(post);
  };

  return (
    <div>
      <LongFormBulkActionsBar
        selectedCount={selectedPosts.size}
        onClearSelection={clearSelection}
        onBulkDelete={handleBulkDelete}
        deleteFetcherState={bulkDeleteFetcher.state}
        type={type}
      />

      <div className="hidden md:block">
        <LongFormTableDesktop
          filteredPosts={filteredPosts}
          selectedPosts={selectedPosts}
          togglePostSelection={togglePostSelection}
          toggleSelectAll={toggleSelectAll}
          sortConfig={sortConfig}
          requestSort={requestSort}
          type={type}
          formatDateCell={formatDateCell}
          getReadingTime={getReadingTime}
          getStatusBadge={getStatusBadge}
          countdowns={countdowns}
          onPostSelect={handleOpenPost}
          onEditPost={onEditPost}
          onReschedulePost={onReschedulePost}
          deleteFetcher={deleteFetcher}
          deleteSession={deleteSession}
          bulkDeleteFetcher={bulkDeleteFetcher}
          nostrUrls={nostrUrls}
          longformRepostFetcher={longformRepostFetcher}
          longformQuoteFetcher={longformQuoteFetcher}
          getFetcherFormData={getFetcherFormData}
          userTimezone={userTimezone}
          userTimeFormat={userTimeFormat}
          dateLocale={dateLocale}
        />
      </div>

      {isMobile ? (
        <LongFormCardListMobile
          useDedicatedScroll={useDedicatedScroll}
          scrollContainerRef={(el) => {
            mobileScrollContainerRef.current = el;
            onScrollContainerReady?.(el ?? null);
          }}
          sortConfig={sortConfig}
          setSortConfig={setSortConfig}
          type={type}
          getDefaultSortKey={getDefaultSortKey}
          combinedContent={combinedContent}
          rowVirtualizer={rowVirtualizer}
          virtualItems={virtualItems}
          openMenuRowKey={openMenuRowKey}
          setOpenMenuRowKey={setOpenMenuRowKey}
          userTimezone={userTimezone}
          userTimeFormat={userTimeFormat}
          selectedPosts={selectedPosts}
          togglePostSelection={togglePostSelection}
          onPostSelect={handleOpenPost}
          onEditPost={onEditPost}
          onReschedulePost={onReschedulePost}
          deleteFetcher={deleteFetcher}
          longformRepostFetcher={longformRepostFetcher}
          longformQuoteFetcher={longformQuoteFetcher}
          prefetchSentinelRef={prefetchSentinelRef}
          sentinelRef={sentinelRef}
          isFetchingNextPage={isFetchingNextPage}
        />
      ) : null}
    </div>
  );
}
