/* Shared read-only scanner for authenticated inventory portals. */
(function () {
    window.createInventoryScanner = function () {
        const el = id => document.getElementById(id);
        const input = el('scanner-barcode-input');
        const start = el('scanner-start-btn');
        const stop = el('scanner-stop-btn');
        const reader = el('scanner-reader');
        const result = el('scanner-result');
        const message = el('scanner-message');
        const select = el('scanner-storefront');
        let access = null;
        let camera = null;
        let generation = 0;
        let lookupGeneration = 0;
        let transition = Promise.resolve();
        let active = false;
        let handling = false;

        function feedback(text, kind = 'info') {
            message.textContent = text;
            message.className = 'text-sm mt-4 ' + ({
                info: 'text-slate-500 dark:text-slate-400',
                error: 'text-rose-600 dark:text-rose-400',
                success: 'text-emerald-600 dark:text-emerald-400'
            }[kind]);
        }

        function controls(running, busy = false) {
            start.classList.toggle('hidden', running);
            stop.classList.toggle('hidden', !running);
            reader.classList.toggle('hidden', !running);
            start.disabled = busy || !access;
            stop.disabled = !access;
            el('scanner-lookup-btn').disabled = !access;
        }

        function enqueue(task) {
            const next = transition.then(task, task);
            transition = next.catch(console.error);
            return next;
        }

        async function cleanup() {
            const instance = camera;
            camera = null;

            if (instance) {
                try {
                    const state = instance.getState();
                    if (instance.isScanning || state === 2 || state === 3) {
                        await instance.stop();
                    }
                } catch (error) {
                    console.warn('Scanner stop:', error);
                }

                try {
                    await instance.clear();
                } catch (_) {}
            }

            reader.querySelectorAll('video').forEach(video => {
                video.srcObject?.getTracks?.().forEach(track => track.stop());
                video.srcObject = null;
            });

            reader.replaceChildren();
        }

        function stopCamera() {
            const id = ++generation;
            active = false;
            controls(false, true);

            if (/^(Starting camera|Camera active)/.test(message.textContent)) {
                feedback('');
            }

            return enqueue(async () => {
                await cleanup();
                if (id === generation) controls(false);
            });
        }

        function leave() {
            ++lookupGeneration;
            result.classList.add('hidden');
            feedback('');
            return stopCamera();
        }

        async function lookup() {
            const id = ++lookupGeneration;
            const barcode = input.value.trim();

            result.classList.add('hidden');

            if (!access) {
                feedback('Inventory access is not ready.', 'error');
                return;
            }

            if (!barcode) {
                feedback('Enter or scan a barcode first.', 'error');
                return;
            }

            const scope = access.role === 'owner'
                ? (select?.value || '')
                : access.storefront;

            if (access.role !== 'owner' && !scope) {
                feedback('No storefront assigned.', 'error');
                return;
            }

            feedback('Looking up product...');

            try {
                // Fresh database lookup with storefront restrictions.
                let query = access.client
                    .from('listings')
                    .select('title,sku,price,stock,storefront,image_url')
                    .eq('sku', barcode);

                if (scope) {
                    query = query.eq('storefront', scope);
                }

                const { data, error } = await query;

                if (id !== lookupGeneration) return;
                if (error) throw error;

                const matches = (data || []).filter(item =>
                    String(item.sku ?? '').trim() === barcode &&
                    (!scope || item.storefront === scope)
                );

                if (!matches.length) {
                    feedback(
                        `No product with barcode ${barcode} was found in ${scope || 'your accessible storefronts'}.`,
                        'error'
                    );
                    return;
                }

                if (matches.length > 1) {
                    feedback(
                        scope
                            ? 'Multiple products have this SKU in the selected storefront. Check the listing records.'
                            : 'Multiple products have this SKU. Select a storefront and try again.',
                        'error'
                    );
                    return;
                }

                const item = matches[0];
                const img = el('scanner-product-img');
                const fallback = el('scanner-product-img-fallback');

                img.classList.toggle('hidden', !item.image_url);
                fallback.classList.toggle('hidden', !!item.image_url);

                if (item.image_url) {
                    img.alt = item.title || 'Product image';
                    img.src = item.image_url;
                } else {
                    img.removeAttribute('src');
                }

                el('scanner-product-title').textContent =
                    item.title || 'Unnamed Product';

                el('scanner-product-sku').textContent =
                    item.sku ?? '-';

                el('scanner-product-price').textContent =
                    (Number(item.price) || 0).toFixed(2);

                el('scanner-product-stock').textContent =
                    item.stock ?? 0;

                el('scanner-product-storefront').textContent =
                    item.storefront || '-';

                result.classList.remove('hidden');
                feedback('Product found.', 'success');

            } catch (error) {
                if (id === lookupGeneration) {
                    feedback(
                        'Could not look up product: ' + (error.message || error),
                        'error'
                    );
                }
            }
        }

        function startCamera() {
            if (!access || active) return;

            if (typeof window.Html5Qrcode !== 'function') {
                feedback(
                    'Camera scanner unavailable. Enter the SKU manually.',
                    'error'
                );
                return;
            }

            if (!window.isSecureContext ||
                !navigator.mediaDevices?.getUserMedia) {
                feedback(
                    'Camera access requires HTTPS or localhost and a supported browser. Enter the SKU manually.',
                    'error'
                );
                return;
            }

            const id = ++generation;
            ++lookupGeneration;

            active = true;
            result.classList.add('hidden');
            controls(true, true);
            feedback('Starting camera...');

            return enqueue(async () => {
                await cleanup();

                if (id !== generation) return;

                try {
                    camera = new window.Html5Qrcode('scanner-reader');

                    await camera.start(
                        { facingMode: 'environment' },
                        { fps: 10 },
                        decoded => {
                            if (id !== generation || handling) return;

                            handling = true;
                            input.value = decoded;

                            const stopped = stopCamera();
                            const stoppedId = generation;

                            stopped.then(() => {
                                if (stoppedId === generation) {
                                    return lookup();
                                }
                            }).finally(() => {
                                handling = false;
                            });
                        },
                        () => {}
                    );

                    if (id !== generation) {
                        await cleanup();
                        return;
                    }

                    controls(true);

                    feedback(
                        'Camera active — hold a barcode in front of the camera.'
                    );

                } catch (error) {
                    await cleanup();

                    if (id === generation) {
                        active = false;
                        controls(false);

                        feedback(
                            'Could not start camera. Check permissions or enter the SKU manually. ' +
                            (error.message || error),
                            'error'
                        );
                    }
                }
            });
        }

        function manualLookup() {
            if (active) {
                const pending = stopCamera();
                const id = generation;

                return pending.then(() => {
                    if (id === generation) return lookup();
                });
            }

            return lookup();
        }

        function setStorefronts(names) {
            if (!select) return;

            const previous = select.value;

            select.replaceChildren(
                new Option('All Storefronts', '')
            );

            [...new Set(names.filter(Boolean))]
                .sort((a, b) =>
                    a.localeCompare(b, undefined, {
                        sensitivity: 'base'
                    })
                )
                .forEach(name =>
                    select.add(new Option(name, name))
                );

            select.value = [...select.options].some(
                option => option.value === previous
            ) ? previous : '';
        }

        start.addEventListener('click', startCamera);
        stop.addEventListener('click', stopCamera);

        el('scanner-lookup-btn').addEventListener(
            'click',
            manualLookup
        );

        input.addEventListener('keydown', event => {
            if (event.key === 'Enter') {
                event.preventDefault();
                manualLookup();
            }
        });

        select?.addEventListener('change', () => {
            leave();
        });

        window.addEventListener('pagehide', leave);

        controls(false);

        return {
            authorize(client, role, storefront = '') {
                if (
                    !['owner', 'storefront_owner', 'worker'].includes(role) ||
                    (role !== 'owner' && !storefront)
                ) return;

                access = { client, role, storefront };
                controls(false);
            },

            leave,
            setStorefronts
        };
    };
})();
