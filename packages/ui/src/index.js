// Lib
export { cn } from "./lib/utils.js";
export { WindowedCollection } from "./components/WindowedCollection.jsx";
export { getSafeAreaInsets } from "./lib/safeArea.js";
export { useSafeAreaInsets } from "./hooks/useSafeAreaInsets.js";

// Core primitives
export { AssistantWordmark } from "./components/AssistantWordmark.jsx";
export { ModuleAssistantPanel } from "./components/ModuleAssistantPanel.jsx";
export { Button, buttonVariants } from "./components/Button.jsx";
export {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "./components/Card.jsx";
export { Badge, badgeVariants } from "./components/Badge.jsx";
export { TypeBadge } from "./components/TypeBadge.jsx";
export { Separator } from "./components/Separator.jsx";
export { Skeleton, FormSkeleton, DetailSkeleton } from "./components/Skeleton.jsx";
export { ProgressBar } from "./components/ProgressBar.jsx";
export { StarRating } from "./components/StarRating.jsx";
export { LoadingState } from "./components/LoadingState.jsx";
export { Avatar, AvatarImage, AvatarFallback } from "./components/Avatar.jsx";
export { PersonAvatar, personInitials } from "./components/PersonAvatar.jsx";
export { PersonOption, personName, personSelectOption } from "./components/PersonOption.jsx";
export { AuthAtmosphere } from "./components/AuthAtmosphere.jsx";

// Forms
export { Label } from "./components/Label.jsx";
export { Input } from "./components/Input.jsx";
export { Textarea } from "./components/Textarea.jsx";
export {
  FieldWrapper,
  TextField,
  PasswordField,
  TextareaField,
  NumberField,
  CurrencyField,
  DateField,
  DateTimeField,
  YearField,
  DropzoneField,
  SelectField,
  PhoneField,
  CheckboxField,
  SwitchField,
  RadioGroupField,
  TagsField,
  ComboboxField,
  CreatableComboboxField,
  CarColorPickerField,
  RelationSelectField,
} from "./components/FormFields.jsx";
export { Combobox } from "./components/Combobox.jsx";
export { MarkdownField } from "./components/MarkdownField.jsx";
export { MarkdownViewer } from "./components/MarkdownViewer.jsx";
export { SortableList } from "./components/SortableList.jsx";
export { DetailViewDesigner } from "./components/DetailViewDesigner.jsx";
export { applyDetailView, defaultDetailView, placedFieldKeys } from "./runly-renderer/detail-view-layout.js";
export { Checkbox } from "./components/Checkbox.jsx";
export { Switch } from "./components/Switch.jsx";
export {
  Select,
  SelectGroup,
  SelectValue,
  SelectTrigger,
  SelectContent,
  SelectLabel,
  SelectItem,
  SelectSeparator,
  SelectScrollUpButton,
  SelectScrollDownButton,
} from "./components/Select.jsx";
export {
  Form,
  FormField,
  FormItem,
  FormLabel,
  FormControl,
  FormDescription,
  FormMessage,
  useFormField,
} from "./components/Form.jsx";

// Navigation & Layout
export { AppShell } from "./components/AppShell.jsx";
export { ModuleSidebar } from "./components/ModuleSidebar.jsx";
export {
  FleetVehicleIcon,
  ModuleNavIcon,
  resolveModuleIcon,
  getModuleIconComponent,
} from "./components/module-icon-registry.jsx";
export {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
} from "./components/Tabs.jsx";
export {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "./components/Accordion.jsx";
export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuGroup,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuRadioGroup,
} from "./components/DropdownMenu.jsx";
export { RecordContextMenu } from "./components/RecordContextMenu.jsx";
export {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuCheckboxItem,
  ContextMenuRadioItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuGroup,
  ContextMenuPortal,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuRadioGroup,
} from "./components/ContextMenu.jsx";
export { SwipeableRow } from "./components/SwipeableRow.jsx";
export {
  Breadcrumb,
  BreadcrumbList,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbPage,
  BreadcrumbSeparator,
  BreadcrumbEllipsis,
} from "./components/Breadcrumb.jsx";

// Data Display
export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
} from "./components/Table.jsx";
export { matchPagePath, buildPagePath, DEVICE_WIDTHS } from "./runly-renderer/page-render-utils.js";
export { DataTable } from "./components/DataTable.jsx";
export { MediaGallery, MediaThumb, FileTile } from "./components/MediaGallery.jsx";
export { useGridZoom, defaultGridColumns, gridZoomBounds } from "./hooks/useGridZoom.js";
export { cachedUrl, forgetUrl, createUrlBatcher } from "./lib/lazy-media.js";
export { groupMedia } from "./lib/media-grouping.js";
export {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
  PaginationPrevious,
  PaginationNext,
  PaginationEllipsis,
} from "./components/Pagination.jsx";

// Overlays & Feedback
export {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
} from "./components/Dialog.jsx";
export { useInsideOverlay } from "./components/overlay-surface-context.js";
export {
  Sheet,
  SheetPortal,
  SheetOverlay,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
} from "./components/Sheet.jsx";
export {
  Popover,
  PopoverTrigger,
  PopoverContent,
  PopoverAnchor,
} from "./components/Popover.jsx";
export {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  TooltipProvider,
} from "./components/Tooltip.jsx";
export { Toaster } from "./components/Toast.jsx";
export { Alert, AlertTitle, AlertDescription } from "./components/Alert.jsx";

// Molecules & Organisms
export { DatePickerField } from "./components/DatePickerField.jsx";
export { PageHeader } from "./components/PageHeader.jsx";
export { UnsavedChangesBar } from "./components/UnsavedChangesBar.jsx";
export { EmptyState } from "./components/EmptyState.jsx";
export { ErrorState } from "./components/ErrorState.jsx";
export { NotFoundState } from "./components/NotFoundState.jsx";
export { StatCard } from "./components/StatCard.jsx";
export { StatStrip } from "./components/StatStrip.jsx";
export { CopyOnDoubleClick } from "./components/CopyOnDoubleClick.jsx";
export { RecordHeader } from "./components/RecordHeader.jsx";
export { FilterByValueButton } from "./components/FilterByValueButton.jsx";
export { isNewTabClick, openInNewTab } from "./runly-renderer/row-open.js";
export { useCopyValue } from "./hooks/useCopyValue.js";
export { copyText } from "./lib/copy-text.js";
export { matchesSearch, normalizeSearchText } from "./lib/search-text.js";
export { DetailHero } from "./components/DetailHero.jsx";
export { AddressFieldsSection } from "./components/AddressFieldsSection.jsx";
export { useGeoData, loadGeoRegions, loadGeoCities } from "./lib/geoData.js";
export { FormCompletionRing } from "./components/FormCompletionRing.jsx";
export { FormPreviewPanel } from "./components/FormPreviewPanel.jsx";
export { SwatchField, DEFAULT_SWATCHES } from "./components/SwatchField.jsx";
export { ProgressMeter } from "./components/ProgressMeter.jsx";
export { RingProgress } from "./components/RingProgress.jsx";
export { SectionCard } from "./components/SectionCard.jsx";
export { SegmentedControl } from "./components/SegmentedControl.jsx";
export { StatusPill } from "./components/StatusPill.jsx";
export { StatusCounters } from "./components/StatusCounters.jsx";
export { AlertPills } from "./components/AlertPills.jsx";
export { RecordShareDialog } from "./components/RecordShareDialog.jsx";
export { recordShareUrl, qrFileName } from "./lib/record-share.js";
export { NumberStepper } from "./components/NumberStepper.jsx";
export { PeekSheet } from "./components/PeekSheet.jsx";
export { ChoiceCardGroup } from "./components/ChoiceCardGroup.jsx";
export { SwipeBackStack } from "./components/SwipeBackStack.jsx";
export { CopyableValue } from "./components/CopyableValue.jsx";
export { TagsComboboxField } from "./components/TagsComboboxField.jsx";
export { SectionIndex } from "./components/SectionIndex.jsx";
export { ImportStepIndicator } from "./components/ImportStepIndicator.jsx";
export { ImportResultDialog } from "./components/ImportResultDialog.jsx";
export { DetailActionBar } from "./components/DetailActionBar.jsx";
export { SearchInput } from "./components/SearchInput.jsx";
export { FilterBar } from "./components/FilterBar.jsx";
export { FilterToolbar } from "./components/FilterToolbar.jsx";
export { ToggleFilter } from "./components/ToggleFilter.jsx";
export { DateRangeFilter } from "./components/DateRangeFilter.jsx";
export { DateRangePanel } from "./components/DateRangePanel.jsx";
export { FilterMenu } from "./components/FilterMenu.jsx";
export { ActiveFilterChips } from "./components/ActiveFilterChips.jsx";
export { ChipTabs, ChipTabPanel } from "./components/ChipTabs.jsx";
export { ListPager, usePagedList } from "./components/ListPager.jsx";
export { IconPickerField } from "./components/IconPickerField.jsx";
export { ICON_CATALOG } from "./components/icon-catalog.js";
export { resolveLucideIcon } from "./components/resolve-icon.js";
export { DynamicTable } from "./components/DynamicTable.jsx";
export { DynamicForm } from "./components/DynamicForm.jsx";
export { ActionMenu } from "./components/ActionMenu.jsx";
export { ToolButton } from "./components/ToolButton.jsx";
export { ConfirmDialog } from "./components/ConfirmDialog.jsx";
export { BackButton } from "./components/BackButton.jsx";
export { MiraiAvatar, setMiraiAvatarRenderer } from "./components/MiraiAvatar.jsx";
export { PublicLinksPanel, QrDialog, createPublicLinksApi, publicLinkUrl } from "./components/PublicLinksPanel.jsx";
export { ShareLinkDialog } from "./components/ShareLinkDialog.jsx";
export { PublicLinkFrame } from "./components/PublicLinkFrame.jsx";
export { ThemedEmojiPicker } from "./components/ThemedEmojiPicker.jsx";
export { IconGlyph } from "./components/IconGlyph.jsx";
export { IconLibraryPanel } from "./components/IconLibraryPanel.jsx";
export {
  allIconNames,
  isKnownIcon,
  getIconNode,
  ICON_CATEGORIES as ICON_LIBRARY_CATEGORIES,
  CURATED_ICONS,
  iconLabel,
  searchCurated,
} from "./lib/icon-library/index.js";
export { BugReportDialog } from "./components/BugReportDialog.jsx";
export { requestBugReport, onBugReportRequest, hasBugReportListener } from "./lib/bugReportBus.js";
export { ContactPicker } from "./components/ContactPicker.jsx";
export { FileCard } from "./components/FileCard.jsx";
export { DistDropZone } from "./components/DistDropZone.jsx";
export { TemplateManager } from "./components/document-templates/TemplateManager.jsx";
export { TemplateFieldReference } from "./components/document-templates/TemplateFieldReference.jsx";
export { ColumnMappingStep } from "./components/ColumnMappingStep.jsx";
export { FileUploader } from "./components/FileUploader.jsx";
export { SignaturePad } from "./components/SignaturePad.jsx";
export { AIUploadDropzone } from "./components/AIUploadDropzone.jsx";
export { AIFlowSteps } from "./components/AIFlowSteps.jsx";
export { WizardSteps } from "./components/WizardSteps.jsx";
export { AdvancedFileViewer, AdvancedFileViewerBase } from "./components/AdvancedFileViewer.jsx";
export { ViewerEnhancerContext } from "./lib/viewer-enhancer.js";
export { useHlsPosterFrame } from "./lib/useHlsPosterFrame.js";
export { useHlsPlayback } from "./lib/useHlsPlayback.js";
export { VideoPlayer } from "./components/VideoPlayer.jsx";
export { captureVideoFrame } from "./lib/captureVideoFrame.js";
export { formatVideoTime, chooseFrameTime } from "./lib/videoTime.js";
export { loadFfmpeg } from "./lib/loadFfmpeg.js";
export { FileVisual } from "./components/FileVisual.jsx";
export {
  getFileKind,
  getKindLabel,
  getKindAccent,
  formatBytes,
  formatDate,
} from "./lib/file-kind.js";
export { AttachmentsPanel } from "./components/AttachmentsPanel.jsx";
export { LinkedTasksPanel } from "./components/LinkedTasksPanel.jsx";
export { DocumentsPanel } from "./components/DocumentsPanel.jsx";
export { ImageViewer } from "./components/ImageViewer.jsx";
export { ImageUploader } from "./components/ImageUploader.jsx";
export { PageFooter } from "./components/PageFooter.jsx";
export { BrandFooter } from "./components/BrandFooter.jsx";

// Responsive / Mobile patterns
export {
  ViewModeSwitch,
  getStoredViewMode,
} from "./components/ViewModeSwitch.jsx";
export { MobileFiltersSheet } from "./components/MobileFiltersSheet.jsx";
export { ImageSourceSheet } from "./components/ImageSourceSheet.jsx";
// Auth + active-company headers for raw fetch() calls (module components too).
export { buildApiHeaders } from "./lib/apiHeaders.js";
export { CameraCaptureDialog } from "./components/CameraCaptureDialog.jsx";
export { AvatarCropDialog } from "./components/AvatarCropDialog.jsx";
export { ImageEditorDialog } from "./components/ImageEditorDialog.jsx";
export { SliderRow } from "./components/ImageEditorPanels.jsx";
export { ViewerImageEditingContext } from "./lib/viewer-image-editing.js";
export { ViewerSharingContext } from "./lib/viewer-sharing.js";
export { viewerShareLink } from "./lib/viewer-file-actions.js";
export { FileAssetField, FileAssetValue, fetchFileAssetUrl } from "./components/FileAssetField.jsx";
export { ChatAttachMenu } from "./components/ChatAttachMenu.jsx";
export { ListLayout } from "./components/ListLayout.jsx";
export { useAttachmentsController, resolveAttachmentFileType } from "./hooks/useAttachmentsController.js";
export { useIsMobile } from "./hooks/useIsMobile.js";
export { FolderTreePanel } from "./components/folder-tree/FolderTreePanel.jsx";
export { FolderTreeDock } from "./components/folder-tree/FolderTreeDock.jsx";
export { useFolderTreeDock } from "./hooks/useFolderTreeDock.js";
export * from "./lib/folder-tree.js";
export { useScrollCollapse } from "./hooks/useScrollCollapse.js";
export { useViewMode } from "./hooks/useViewMode.js";
export { useColumnResize, COLUMN_MIN_WIDTH, COLUMN_MAX_WIDTH } from "./hooks/useColumnResize.js";
export { ColumnResizeHandle } from "./components/ColumnResizeHandle.jsx";
export { useKeyboardInset, useKeyboardOpen, useKeyboardViewport } from "./hooks/useKeyboardInset.js";
export {
  computeKeyboardInset,
  isKeyboardOpen,
  isCaretHiddenByKeyboard,
  computeCaretScrollDelta,
} from "./lib/keyboardInset.js";
export { useCoarsePointer, useHasHover } from "./hooks/usePointerCapabilities.js";
export { useIsolatedScroll } from "./hooks/useIsolatedScroll.js";
export { useLongPress, createLongPressController } from "./hooks/useLongPress.js";
export { useMarqueeSelect } from "./hooks/useMarqueeSelect.jsx";
export { createAutoScroller } from "./lib/autoscroll.js";
export { useDayDrag } from "./hooks/useDayDrag.js";
export { useSwipeToReply, createSwipeController } from "./hooks/useSwipeToReply.js";

// runly.activity
export { ActivityTimeline } from "./components/ActivityTimeline.jsx";
export { AuditTrail } from "./components/AuditTrail.jsx";
export { FormSaveBar } from "./components/FormSaveBar.jsx";
export { ActivityDrawer } from "./components/ActivityDrawer.jsx";
export { ActivityBellTrigger } from "./components/ActivityBellTrigger.jsx";

// Runly blueprint renderer
export {
  AtlasTable,
  AtlasForm,
  AtlasDetail,
  AtlasCrudView,
  AtlasCardView,
  RunlyTable,
  RunlyForm,
  RunlyDetail,
  RunlyCrudView,
  RecordSplitView,
  RecordListPane,
  RunlyCardView,
  RunlyDashboard,
  RunlyPage,
  RunlyKanban,
  RunlyRecordsView,
  RUNLY_RECORDS_VIEW_KINDS,
  RunlyCardsView,
  RunlyCalendarView,
  RunlyTimelineView,
  RunlyReportView,
  dashboardWidgetRegistry,
  BulkActionBar,
  normalizeSpanishLabel,
  shouldUsePageMode,
  CostsSummaryPanel,
  fetchSignedUrl,
  fetchUserAvatarSignedUrl,
  DynamicFieldsSection,
} from "./runly-renderer/index.js";

export { UserSearchModal } from "./components/UserSearchModal.jsx";

export {
  default as MentionTextarea,
  renderMentionText,
  parseMentionIds,
} from "./components/MentionTextarea.jsx";
export { renderRichText, splitUrls, findFirstUrl } from "./lib/chatRichText.jsx";
export {
  ENTITY_TOKEN_SOURCE, PlainEntityChip, parseEntityTokens, renderEntityToken, setEntityTokenRenderer, stripEntityTokens,
} from "./lib/entityTokens.jsx";
export { CommentThread } from "./components/CommentThread.jsx";

export { OfflineIndicator } from "./components/OfflineIndicator.jsx";
export { SyncStatusBar } from "./components/SyncStatusBar.jsx";
export { SyncStatusPopover } from "./components/SyncStatusPopover.jsx";
export { PendingMutationsPanel } from "./components/PendingMutationsPanel.jsx";
export { ConflictResolutionDialog } from "./components/ConflictResolutionDialog.jsx";
export { OfflineDataNotice } from "./components/OfflineDataNotice.jsx";
export { ConflictDialog } from "./components/ConflictDialog.jsx";

export { OfficeDocumentEditor } from "./components/OfficeDocumentEditor.jsx";
export { OfficeAttachmentAction } from "./components/OfficeAttachmentAction.jsx";
export { OfficeActionsContext, useOfficeActions } from "./components/office-actions-context.js";

// Module kit for RME3 CUSTOM screens (spec 2026-10-03-rme3-module-platform-v2 §5.4)
export { ModulePage } from "./components/module-kit/ModulePage.jsx";
export { FormSection, FieldGrid } from "./components/module-kit/FormSection.jsx";
export { DetailHeader } from "./components/module-kit/DetailHeader.jsx";
export { EntityTable, EntityForm, EntityDetail } from "./components/module-kit/EntityViews.jsx";
export { ModuleRuntimeProvider, useModuleRuntime } from "./lib/module-runtime/ModuleRuntimeContext.jsx";
export { useEntityList, useEntityRecord, useEntityMutations } from "./lib/module-runtime/useEntity.js";
export {
  findEntityBlueprint,
  entityApiPath,
  entityFields,
  listModuleEntities,
  extractBlueprintFields,
} from "./lib/module-runtime/entity-helpers.js";
// Record title without ever falling back to an id (record-label.js).
export { resolveRecordLabel } from "./runly-renderer/record-label.js";

export { RuntimeAdaptersProvider, setHostFetch } from "./lib/module-runtime/RuntimeAdapters.jsx";
export { IsolatedComponent } from "./secure-runtime/IsolatedComponent.jsx";
