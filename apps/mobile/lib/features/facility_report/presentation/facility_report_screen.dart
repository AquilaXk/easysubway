import 'dart:async';

import 'package:flutter/material.dart';
import '../../../accessible_design.dart';
import '../../../app/easy_subway_family_app_bar.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../core/ui/subway_tile_group.dart';
import '../../../core/ui/word_joiner_text.dart';
import '../../../design_tokens.dart';
import '../../../mobile_error_reporter.dart';
import '../application/facility_report_controller.dart';
import '../application/facility_report_state.dart';
import '../data/image_picker_facility_report_photo_picker.dart';
import '../domain/facility_report_photo.dart';
import '../domain/facility_report_repository.dart';
import '../domain/facility_report_target.dart';
import '../domain/facility_report_type.dart';
import 'facility_report_form_components.dart';
import 'facility_report_type_options.dart';

const _facilityReportPagePadding = EdgeInsets.fromLTRB(16, 16, 16, 32);
const _facilityReportContentPadding = EdgeInsets.zero;
// 계약 `report-api.openapi.yaml`의 description maxLength와 맞춘다.
const _facilityReportDescriptionMaxLength = 1000;

class FacilityReportScreen extends StatefulWidget {
  const FacilityReportScreen({
    required this.repository,
    required this.target,
    this.photoPicker,
    this.deviceCameraPhotoPicker,
    this.deviceGalleryPhotoPicker,
    this.lostPhotoRestorer,
    this.draftTargetStore,
    this.initialPhotoAttachment,
    super.key,
  });

  final FacilityReportRepository repository;
  final FacilityReportTarget target;
  final FacilityReportPhotoPicker? photoPicker;
  final FacilityReportPhotoPicker? deviceCameraPhotoPicker;
  final FacilityReportPhotoPicker? deviceGalleryPhotoPicker;
  final FacilityReportLostPhotoRestorer? lostPhotoRestorer;
  final FacilityReportDraftTargetStore? draftTargetStore;
  final FacilityReportPhotoAttachment? initialPhotoAttachment;

  @override
  State<FacilityReportScreen> createState() => _FacilityReportScreenState();
}

class _FacilityReportScreenState extends State<FacilityReportScreen> {
  late final FacilityReportController _controller;
  late final ImagePickerFacilityReportPhotoPicker _defaultPhotoPicker;
  final TextEditingController _descriptionController = TextEditingController();
  final FocusNode _descriptionFocusNode = FocusNode();
  final GlobalKey _descriptionFieldContainerKey = GlobalKey();
  late final List<FacilityReportTypeOption> _reportTypeOptions;
  late FacilityReportTypeOption _selectedType;
  FacilityReportPhotoAttachment? _photoAttachment;
  String _photoMessage = '';
  bool _isPhotoFailure = false;
  bool _isConfirmingPhotoUse = false;
  bool _isPickingPhoto = false;

  @override
  void initState() {
    super.initState();
    // 대상 시설 타입·현재 상태에 유효한 제보 유형만 노출한다(서버 enum은 그대로).
    _reportTypeOptions = facilityReportTypeOptionsFor(
      facilityType: widget.target.facilityType,
      facilityStatus: widget.target.facilityStatus,
    );
    _selectedType = _reportTypeOptions.first;
    _controller = FacilityReportController(repository: widget.repository)
      ..addListener(_onReportStateChanged);
    _defaultPhotoPicker = ImagePickerFacilityReportPhotoPicker();
    _photoAttachment = widget.initialPhotoAttachment;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) {
        unawaited(_restoreLostPhoto());
      }
    });
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final l10n = context.l10n;
    _controller.l10n = l10n;
    if (widget.initialPhotoAttachment != null &&
        _photoMessage.isEmpty &&
        !_isPhotoFailure) {
      _photoMessage = l10n.facilityReportPhotoAdded;
    }
  }

  @override
  void dispose() {
    _controller.removeListener(_onReportStateChanged);
    _controller.dispose();
    _descriptionController.dispose();
    _descriptionFocusNode.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final state = _controller.state;
    final isLoading = state.status == FacilityReportViewStatus.loading;
    final reportResult = state.result;
    final hasSubmittedReport = reportResult != null;
    final isSubmitDisabled = isLoading || hasSubmittedReport;

    return Scaffold(
      key: const Key('facilityReportScreen'),
      backgroundColor: EasySubwayPalette.of(context).surfaceScaffold,
      appBar: EasySubwayFamilyAppBar(
        key: const Key('facilityReportAppBar'),
        title: Text(l10n.facilityStatusReportAction),
        backButtonKey: const Key('facilityReportBackButton'),
        dividerKey: const Key('facilityReportHeaderDivider'),
      ),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: _facilityReportPagePadding,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              FacilityReportSectionTitle(
                title: l10n.facilityReportSectionTarget,
              ),
              FacilityReportHeader(target: widget.target),
              const SizedBox(height: EasySubwaySpacing.lg),
              SubwayTileGroup(
                header: l10n.facilityReportQuestionWhat,
                children: [
                  for (final option in _reportTypeOptions)
                    FacilityReportTypeRow(
                      option: option,
                      selected: option == _selectedType,
                      onTap: isLoading || hasSubmittedReport
                          ? null
                          : () => setState(() => _selectedType = option),
                    ),
                ],
              ),
              const SizedBox(height: EasySubwaySpacing.lg),
              FacilityReportSectionTitle(
                title: l10n.facilityReportSectionDetails,
              ),
              DecoratedBox(
                decoration: ShapeDecoration(
                  color: EasySubwayPalette.of(context).surfaceDefault,
                  shape: RoundedRectangleBorder(
                    borderRadius: const BorderRadius.all(
                      Radius.circular(EasySubwayRadius.card),
                    ),
                    side: BorderSide(
                      color: EasySubwayPalette.of(context).borderSubtle,
                    ),
                  ),
                ),
                child: Padding(
                  padding: const EdgeInsets.all(EasySubwaySpacing.lg),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      KeyedSubtree(
                        key: _descriptionFieldContainerKey,
                        child: TextField(
                          key: const Key('facilityReportDescriptionInput'),
                          controller: _descriptionController,
                          focusNode: _descriptionFocusNode,
                          enabled: !isLoading && !hasSubmittedReport,
                          minLines: 2,
                          maxLines: 5,
                          maxLength: _facilityReportDescriptionMaxLength,
                          textInputAction: TextInputAction.newline,
                          style: TextStyle(
                            fontSize: EasySubwayTypography.section,
                            color: EasySubwayPalette.of(context).text,
                            height: 1.4,
                          ),
                          decoration: InputDecoration(
                            hintText: keepWordsWhole(
                              l10n.facilityReportDescriptionHint,
                            ),
                            hintMaxLines: 3,
                            hintStyle: TextStyle(
                              color: EasySubwayPalette.of(context).mutedText,
                              fontSize: EasySubwayTypography.section,
                            ),
                            filled: true,
                            fillColor: EasySubwayPalette.of(
                              context,
                            ).surfaceScaffold,
                            contentPadding: const EdgeInsets.all(12),
                            border: OutlineInputBorder(
                              borderRadius: facilityReportCardRadius,
                              borderSide: BorderSide(
                                color: EasySubwayPalette.of(
                                  context,
                                ).borderSubtle,
                              ),
                            ),
                            enabledBorder: OutlineInputBorder(
                              borderRadius: facilityReportCardRadius,
                              borderSide: BorderSide(
                                color: EasySubwayPalette.of(
                                  context,
                                ).borderSubtle,
                              ),
                            ),
                            focusedBorder: OutlineInputBorder(
                              borderRadius: facilityReportCardRadius,
                              borderSide: BorderSide(
                                color: EasySubwayPalette.of(context).primary,
                                width: 1.5,
                              ),
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(height: 12),
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              l10n.facilityReportPhotoOptional,
                              style: TextStyle(
                                fontSize: EasySubwayTypography.label,
                                fontWeight: EasySubwayFontWeight.emphasis,
                                color: EasySubwayPalette.of(
                                  context,
                                ).contentSecondary,
                                height: 1.25,
                              ),
                            ),
                          ),
                          Text(
                            l10n.facilityReportPhotoCount(
                              _photoAttachment == null ? 0 : 1,
                            ),
                            key: const Key('facilityReportPhotoCount'),
                            style: TextStyle(
                              fontSize: EasySubwayTypography.caption,
                              color: EasySubwayPalette.of(context).mutedText,
                              height: 1.25,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 8),
                      Align(
                        alignment: Alignment.centerLeft,
                        child: OutlinedButton.icon(
                          key: const Key('facilityReportAddPhotoButton'),
                          onPressed:
                              isLoading ||
                                  hasSubmittedReport ||
                                  _isConfirmingPhotoUse ||
                                  _isPickingPhoto
                              ? null
                              : _pickPhoto,
                          style: OutlinedButton.styleFrom(
                            foregroundColor: EasySubwayPalette.of(context).text,
                            side: BorderSide(
                              color: EasySubwayPalette.of(context).line,
                            ),
                            minimumSize: const Size(0, 48),
                            padding: const EdgeInsets.symmetric(
                              horizontal: 16,
                              vertical: 12,
                            ),
                            shape: const RoundedRectangleBorder(
                              borderRadius: facilityReportCardRadius,
                            ),
                          ),
                          icon: _isPickingPhoto
                              ? const SizedBox(
                                  width: 20,
                                  height: 20,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2.5,
                                  ),
                                )
                              : AppSvgIcon.tabler(
                                  'camera',
                                  size: 19,
                                  color: EasySubwayPalette.of(
                                    context,
                                  ).secondaryText,
                                ),
                          label: Text(
                            _photoAttachment == null
                                ? l10n.facilityReportPhotoAdd
                                : l10n.facilityReportPhotoChange,
                            style: const TextStyle(
                              fontWeight: EasySubwayFontWeight.regular,
                              fontSize: EasySubwayTypography.body,
                            ),
                          ),
                        ),
                      ),
                      if (_photoMessage.isNotEmpty) ...[
                        const SizedBox(height: 10),
                        FacilityReportFormMessage(
                          message: _photoMessage,
                          isFailure: _isPhotoFailure,
                        ),
                      ],
                    ],
                  ),
                ),
              ),
              if (state.message.isNotEmpty) ...[
                const SizedBox(height: 16),
                Padding(
                  padding: _facilityReportContentPadding,
                  child: FacilityReportMessage(state: state),
                ),
              ],
              if (reportResult != null) ...[
                const SizedBox(height: 16),
                Padding(
                  padding: _facilityReportContentPadding,
                  child: FacilityReportStatusPanel(
                    result: reportResult,
                    isLoading: isLoading,
                    onRefresh: _controller.refreshCurrentReport,
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
      bottomNavigationBar: ColoredBox(
        color: EasySubwayPalette.of(context).surface,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Divider(
              height: 1,
              thickness: 1,
              color: EasySubwayPalette.of(context).line,
            ),
            SafeArea(
              top: false,
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: EasySubwaySpacing.xl - EasySubwaySpacing.xs,
                  vertical: EasySubwaySpacing.sm,
                ),
                child: SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    key: const Key('facilityReportSubmitButton'),
                    onPressed: isSubmitDisabled ? null : _submit,
                    style: FilledButton.styleFrom(
                      minimumSize: const Size.fromHeight(
                        EasySubwayTouchTarget.primary,
                      ),
                      backgroundColor: EasySubwayPalette.of(context).primary,
                      shape: const RoundedRectangleBorder(
                        borderRadius: facilityReportCardRadius,
                      ),
                      textStyle: Theme.of(context).textTheme.labelLarge
                          ?.copyWith(
                            fontSize: EasySubwayTypography.title,
                            fontWeight: EasySubwayFontWeight.emphasis,
                          ),
                    ),
                    icon: isLoading
                        ? const SizedBox(
                            width: 22,
                            height: 22,
                            child: CircularProgressIndicator(strokeWidth: 2.5),
                          )
                        : Padding(
                            padding: const EdgeInsets.only(right: 4),
                            child: AppSvgIcon.tabler(
                              'send',
                              size: 19,
                              color: EasySubwayPalette.of(context).onPrimary,
                            ),
                          ),
                    label: Text(
                      hasSubmittedReport
                          ? l10n.facilityReportSubmitted
                          : l10n.facilityReportSubmit,
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  void _onReportStateChanged() {
    if (mounted) {
      setState(() {});
    }
  }

  Future<void> _submit() async {
    final description = _descriptionController.text.trim();
    if (description.isEmpty) {
      await _showDescriptionRequiredDialog();
      if (!mounted) {
        return;
      }
      await _revealDescriptionInput();
      return;
    }
    if (_photoAttachment != null) {
      final confirmed = await _confirmReportUpload();
      if (!mounted || !confirmed) {
        return;
      }
    }
    unawaited(
      _controller.submit(
        target: widget.target,
        selectedType: _selectedType,
        description: description,
        photoAttachment: _photoAttachment,
      ),
    );
  }

  Future<void> _showDescriptionRequiredDialog() async {
    final l10n = context.l10n;
    await showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
        key: const Key('facilityReportDescriptionRequiredDialog'),
        icon: AppSvgIcon.tabler(
          'alert-circle',
          size: 36,
          color: EasySubwayPalette.of(context).red,
        ),
        content: Text(
          l10n.facilityReportDescriptionRequired,
          key: const Key('facilityReportDescriptionMessage'),
          textAlign: TextAlign.center,
        ),
        actions: [
          SizedBox(
            width: double.infinity,
            child: FilledButton(
              key: const Key('facilityReportDescriptionRequiredConfirmButton'),
              onPressed: () => Navigator.of(context).pop(),
              child: Text(l10n.commonConfirm),
            ),
          ),
        ],
      ),
    );
  }

  Future<void> _revealDescriptionInput() async {
    final fieldContext = _descriptionFieldContainerKey.currentContext;
    if (!mounted || fieldContext == null) {
      return;
    }
    await Scrollable.ensureVisible(
      fieldContext,
      alignment: 0.1,
      duration: const Duration(milliseconds: 200),
    );
    if (mounted) {
      _descriptionFocusNode.requestFocus();
    }
  }

  Future<bool> _confirmReportUpload() async {
    final l10n = context.l10n;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(l10n.facilityReportUploadDisclosureTitle),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(l10n.facilityReportUploadDisclosurePurpose),
            const SizedBox(height: 8),
            Text(l10n.facilityReportUploadDisclosureScope),
          ],
        ),
        actions: [
          Row(
            children: [
              Expanded(
                child: OutlinedButton(
                  onPressed: () => Navigator.of(context).pop(false),
                  child: Text(l10n.commonCancel),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: FilledButton(
                  key: const Key('facilityReportUploadConfirmButton'),
                  onPressed: () => Navigator.of(context).pop(true),
                  child: Text(l10n.facilityReportSubmit),
                ),
              ),
            ],
          ),
        ],
      ),
    );
    return confirmed ?? false;
  }

  Future<bool> _confirmPhotoUse() async {
    final l10n = context.l10n;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(l10n.facilityReportPhotoConfirmTitle),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(l10n.facilityReportPhotoConfirmPrivacy),
            const SizedBox(height: 8),
            Text(l10n.facilityReportPhotoConfirmMasking),
          ],
        ),
        actions: [
          Row(
            children: [
              Expanded(
                child: OutlinedButton(
                  onPressed: () => Navigator.of(context).pop(false),
                  child: Text(l10n.commonCancel),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: FilledButton(
                  onPressed: () => Navigator.of(context).pop(true),
                  child: Text(l10n.facilityReportContinue),
                ),
              ),
            ],
          ),
        ],
      ),
    );
    return confirmed ?? false;
  }

  Future<void> _pickPhoto() async {
    if (_isConfirmingPhotoUse || _isPickingPhoto) {
      return;
    }
    final l10n = context.l10n;
    setState(() => _isConfirmingPhotoUse = true);
    final confirmed = await _confirmPhotoUse();
    if (!mounted) {
      return;
    }
    if (!confirmed) {
      setState(() => _isConfirmingPhotoUse = false);
      return;
    }
    setState(() {
      _isConfirmingPhotoUse = false;
      _isPickingPhoto = true;
      _photoMessage = '';
      _isPhotoFailure = false;
    });
    try {
      await _saveDraftTargetForPhotoPicker();
      final picker = widget.photoPicker ?? _pickPhotoWithDevicePicker;
      final photo = await picker();
      if (!mounted || photo == null) {
        return;
      }
      setState(() {
        _photoAttachment = photo;
        _photoMessage = l10n.facilityReportPhotoAdded;
        _isPhotoFailure = false;
      });
    } on FacilityReportPhotoException catch (error) {
      if (mounted) {
        setState(() {
          _photoAttachment = null;
          _photoMessage = error.messageOf(l10n);
          _isPhotoFailure = true;
        });
      }
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '시설 제보 사진 첨부 중 예외가 발생했습니다.',
      );
      if (mounted) {
        setState(() {
          _photoAttachment = null;
          _photoMessage = l10n.facilityReportPhotoAddFailed;
          _isPhotoFailure = true;
        });
      }
    } finally {
      await _clearDraftTargetForPhotoPicker();
      if (mounted) {
        setState(() => _isPickingPhoto = false);
      }
    }
  }

  Future<void> _restoreLostPhoto() async {
    if (_photoAttachment != null) {
      return;
    }
    final restorer = widget.lostPhotoRestorer;
    if (restorer == null) {
      return;
    }
    final l10n = context.l10n;
    try {
      final photo = await restorer();
      if (!mounted || photo == null || _photoAttachment != null) {
        return;
      }
      setState(() {
        _photoAttachment = photo;
        _photoMessage = l10n.facilityReportPhotoAdded;
        _isPhotoFailure = false;
      });
    } on FacilityReportPhotoException catch (error) {
      if (mounted) {
        setState(() {
          _photoMessage = error.messageOf(l10n);
          _isPhotoFailure = true;
        });
      }
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '시설 제보 사진 선택 복구 중 예외가 발생했습니다.',
      );
      if (mounted) {
        setState(() {
          _photoMessage = l10n.facilityReportPhotoReselect;
          _isPhotoFailure = true;
        });
      }
    }
  }

  Future<void> _saveDraftTargetForPhotoPicker() async {
    try {
      await widget.draftTargetStore?.saveTarget(widget.target);
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '시설 제보 사진 선택 대상 저장 중 예외가 발생했습니다.',
      );
    }
  }

  Future<void> _clearDraftTargetForPhotoPicker() async {
    try {
      await widget.draftTargetStore?.clearTarget();
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '시설 제보 사진 선택 대상 정리 중 예외가 발생했습니다.',
      );
    }
  }

  Future<FacilityReportPhotoAttachment?> _pickPhotoWithDevicePicker() async {
    final takePhoto =
        widget.deviceCameraPhotoPicker ?? _defaultPhotoPicker.takePhoto;
    final pickFromGallery =
        widget.deviceGalleryPhotoPicker ?? _defaultPhotoPicker.pickFromGallery;
    final l10n = context.l10n;
    final picker = await showModalBottomSheet<FacilityReportPhotoPicker>(
      context: context,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: AppSvgIcon.tabler(
                'camera',
                size: 20,
                color: EasySubwayPalette.of(context).contentSecondary,
              ),
              title: Text(l10n.facilityReportTakePhoto),
              onTap: () => Navigator.of(context).pop(takePhoto),
            ),
            ListTile(
              leading: AppSvgIcon.tabler(
                'photo',
                size: 20,
                color: EasySubwayPalette.of(context).contentSecondary,
              ),
              title: Text(l10n.facilityReportPickFromAlbum),
              onTap: () => Navigator.of(context).pop(pickFromGallery),
            ),
          ],
        ),
      ),
    );
    return picker?.call();
  }
}
