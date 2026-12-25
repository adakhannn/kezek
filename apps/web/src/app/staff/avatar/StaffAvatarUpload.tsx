'use client';

import NextImage from 'next/image';
import React, {useEffect, useRef, useState} from 'react';

import { useSelectedStaffId } from '../staffSelectionContext';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import {Button} from '@/components/ui/Button';
import {ToastContainer} from '@/components/ui/Toast';
import {useToast} from '@/hooks/useToast';
import {logError} from '@/lib/log';
import { pagesChanged } from '@/lib/pagesChanged';
import { staffSelectionHeaders } from '@/lib/staffSelection';
import { displayAvatarUrl } from '@/lib/supabaseProxyClient';

async function createImage(src: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = (err) => reject(err);
        img.src = src;
    });
}

async function getCenteredSquareBlob(file: File): Promise<{blob: Blob; dataUrl: string}> {
    const reader = new FileReader();
    const dataUrl: string = await new Promise((resolve, reject) => {
        reader.onloadend = () => resolve(reader.result as string);
        reader.onerror = (err) => reject(err);
        reader.readAsDataURL(file);
    });

    const image = await createImage(dataUrl);
    const size = Math.min(image.width, image.height);
    const offsetX = (image.width - size) / 2;
    const offsetY = (image.height - size) / 2;

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
        throw new Error('Canvas not supported');
    }
    canvas.width = size;
    canvas.height = size;
    ctx.drawImage(image, offsetX, offsetY, size, size, 0, 0, size, size);

    const blob: Blob = await new Promise((resolve, reject) => {
        canvas.toBlob(
            (b) => {
                if (b) resolve(b);
                else reject(new Error('Failed to create cropped image'));
            },
            'image/jpeg',
            0.9
        );
    });

    const croppedDataUrl: string = await new Promise((resolve) => {
        const r = new FileReader();
        r.onloadend = () => resolve(r.result as string);
        r.readAsDataURL(blob);
    });

    return {blob, dataUrl: croppedDataUrl};
}

export default function StaffAvatarUpload({
    staffId,
    currentAvatarUrl,
    onUploaded,
}: {
    staffId: string;
    currentAvatarUrl: string | null;
    onUploaded?: (url: string) => void;
}) {
    const { t } = useLanguage();
    const toast = useToast();
    // The staff card on screen: a master of several businesses edits this card's photo (ARCH-02).
    const selectedStaffId = useSelectedStaffId();
    const [uploading, setUploading] = useState(false);
    const [preview, setPreview] = useState<string | null>(currentAvatarUrl);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [croppedFile, setCroppedFile] = useState<File | null>(null);

    // Обновляем preview при изменении currentAvatarUrl
    useEffect(() => {
        setPreview(currentAvatarUrl);
    }, [currentAvatarUrl]);

    const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        if (!file.type.startsWith('image/')) {
            toast.showError(t('staff.avatar.error.selectImage', 'Please select an image'));
            return;
        }

        if (file.size > 5 * 1024 * 1024) {
            toast.showError(t('staff.avatar.error.fileSize', 'File size must not exceed 5MB'));
            return;
        }

        getCenteredSquareBlob(file)
            .then(({blob, dataUrl}) => {
                const cropped = new File([blob], `avatar-${staffId}.jpg`, {type: 'image/jpeg'});
                setCroppedFile(cropped);
                setPreview(dataUrl);
            })
            .catch((error) => {
                logError('StaffAvatarUpload', 'Crop error', error);
                toast.showError(t('staff.avatar.error.process', 'Failed to process image. Try another photo.'));
            });
    };

    const handleUpload = async () => {
        const file = croppedFile;
        if (!file) return;

        setUploading(true);
        try {
            const formData = new FormData();
            formData.append('file', file);

            const response = await fetch('/api/staff/avatar/upload', {
                method: 'POST',
                body: formData,
                headers: staffSelectionHeaders(selectedStaffId),
            });

            const result = await response.json();

            if (!result.ok) {
                throw new Error(result.error || t('staff.avatar.error.upload', 'Upload error'));
            }

            // The route answers { ok, data: { url } } (createSuccessResponse); there is no top-level url.
            const url: string = result.data?.url ?? result.url;
            setPreview(url);
            setCroppedFile(null);
            if (fileInputRef.current) {
                fileInputRef.current.value = '';
            }
            onUploaded?.(url);
            toast.showSuccess(t('staff.avatar.success.uploaded', 'Avatar updated'));
            pagesChanged();
        } catch (error) {
            logError('StaffAvatarUpload', 'Error uploading avatar', error);
            const errorMessage = error instanceof Error ? error.message : t('staff.avatar.error.unknown', 'Unknown error');
            toast.showError(t('staff.avatar.error.uploadFailed', 'Error uploading avatar: {error}').replace('{error}', errorMessage));
        } finally {
            setUploading(false);
        }
    };

    const handleRemove = async () => {
        if (!currentAvatarUrl) return;

        setUploading(true);
        try {
            const response = await fetch('/api/staff/avatar/remove', {
                method: 'POST',
                headers: staffSelectionHeaders(selectedStaffId),
            });

            const result = await response.json();

            if (!result.ok) {
                throw new Error(result.error || t('staff.avatar.error.remove', 'Remove error'));
            }

            setPreview(null);
            setCroppedFile(null);
            if (fileInputRef.current) {
                fileInputRef.current.value = '';
            }
            onUploaded?.('');
            toast.showSuccess(t('staff.avatar.success.removed', 'Avatar removed'));
            pagesChanged();
        } catch (error) {
            logError('StaffAvatarUpload', 'Error removing avatar', error);
            toast.showError(t('staff.avatar.error.removeFailed', 'Error removing avatar. Please try again.'));
        } finally {
            setUploading(false);
        }
    };

    return (
        <div className="space-y-4">
            <div className="flex items-center gap-4">
                <div className="relative h-24 w-24 overflow-hidden rounded-full border-2 border-[var(--border-default)] bg-[var(--surface-raised)]">
                    {preview ? (
                        <NextImage
                            unoptimized
                            width={96}
                            height={96}
                            src={displayAvatarUrl(preview)}
                            alt={t('staff.avatar.alt', 'Avatar')}
                            className="h-full w-full object-cover"
                            onError={(e) => {
                                logError('StaffAvatarUpload', 'Error loading avatar image', { preview });
                                e.currentTarget.style.display = 'none';
                            }}
                        />
                    ) : (
                        <div className="flex h-full w-full items-center justify-center text-[var(--text-muted)]">
                            <svg className="h-12 w-12" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                            </svg>
                        </div>
                    )}
                </div>
                <div className="flex-1 space-y-2">
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        onChange={handleFileSelect}
                        className="hidden"
                        id="avatar-upload"
                    />
                    <Button
                        variant="outline"
                        size="sm"
                        disabled={uploading}
                        onClick={() => fileInputRef.current?.click()}
                    >
                        {preview && preview !== currentAvatarUrl 
                            ? t('staff.avatar.change', 'Change photo')
                            : t('staff.avatar.upload', 'Upload photo')
                        }
                    </Button>
                    {preview && preview !== currentAvatarUrl && (
                        <div className="flex gap-2">
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={handleUpload}
                                disabled={uploading || !croppedFile}
                                isLoading={uploading}
                            >
                                {t('staff.avatar.save', 'Save')}
                            </Button>
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                    setPreview(currentAvatarUrl);
                                    setCroppedFile(null);
                                    if (fileInputRef.current) {
                                        fileInputRef.current.value = '';
                                    }
                                }}
                                disabled={uploading}
                            >
                                {t('staff.avatar.cancel', 'Cancel')}
                            </Button>
                        </div>
                    )}
                    {currentAvatarUrl && (
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={handleRemove}
                            disabled={uploading}
                            isLoading={uploading}
                            className="text-[var(--status-danger-text)] hover:text-[var(--status-danger-text)]"
                        >
                            {t('staff.avatar.remove', 'Remove photo')}
                        </Button>
                    )}
                </div>
            </div>
            <p className="text-xs text-[var(--text-muted)]">
                {t('staff.avatar.hint', 'Recommended size: square image (e.g., 200x200px). Maximum file size: 5MB')}
            </p>
            <ToastContainer toasts={toast.toasts} onRemove={toast.removeToast} />
        </div>
    );
}


