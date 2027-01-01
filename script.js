document.addEventListener('DOMContentLoaded', () => {

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const hasParticles = document.documentElement.classList.contains('has-particles');

    // 1. Sticky Navigation Blur Effect
    const nav = document.querySelector('.glass-nav');
    window.addEventListener('scroll', () => {
        if (window.scrollY > 50) {
            nav.classList.add('scrolled');
        } else {
            nav.classList.remove('scrolled');
        }
    });


    // Light / dark mode (the saved choice is applied in <head>, before first paint)
    const root = document.documentElement;
    const themeToggle = document.querySelector('.theme-toggle');
    const labelToggle = () => themeToggle.setAttribute('aria-label',
        `Switch to ${root.dataset.theme === 'light' ? 'dark' : 'light'} mode`);
    labelToggle();
    themeToggle.addEventListener('click', () => {
        root.dataset.theme = root.dataset.theme === 'light' ? 'dark' : 'light';
        try { localStorage.setItem('theme', root.dataset.theme); } catch (e) { /* storage blocked */ }
        labelToggle();
    });
    // Going Back can restore a page from memory, still in the theme it was left in
    window.addEventListener('pageshow', (e) => {
        if (!e.persisted) return;
        try { root.dataset.theme = localStorage.getItem('theme') || 'dark'; } catch (err) { /* storage blocked */ }
        labelToggle();
    });


    // 2. Intersection Observer for Scroll Reveals
    const revealElements = document.querySelectorAll('.reveal');

    const revealObserver = new IntersectionObserver((entries, observer) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                entry.target.classList.add('active');
                // Optional: Stop observing once revealed
                // observer.unobserve(entry.target);
            }
        });
    }, {
        threshold: 0.1, // Trigger when 10% of element is visible
        rootMargin: "0px 0px -50px 0px"
    });

    revealElements.forEach(el => revealObserver.observe(el));


    // 3. 3D Tilt Effect on Project Cards
    const canTilt = !reducedMotion && window.matchMedia('(hover: hover)').matches;
    const tiltCards = canTilt ? document.querySelectorAll('.tilt-card') : [];

    tiltCards.forEach(card => {
        const inner = card.querySelector('.card-inner');

        card.addEventListener('mousemove', (e) => {
            const rect = card.getBoundingClientRect();
            const x = e.clientX - rect.left; // x position within the element
            const y = e.clientY - rect.top; // y position within the element
            
            const centerX = rect.width / 2;
            const centerY = rect.height / 2;
            
            // Calculate rotation (max 6 degrees)
            const rotateX = ((y - centerY) / centerY) * -6;
            const rotateY = ((x - centerX) / centerX) * 6;

            // Light that follows the cursor across the card
            inner.style.setProperty('--mx', `${x}px`);
            inner.style.setProperty('--my', `${y}px`);
            
            // Apply transform to inner card, not the wrapper to preserve perspective
            inner.style.transform = `rotateX(${rotateX}deg) rotateY(${rotateY}deg) scale3d(1.02, 1.02, 1.02)`;
            inner.style.boxShadow = `
                ${(x - centerX) / 10 * -1}px 
                ${(y - centerY) / 10 * -1 + 10}px 
                40px rgba(0, 0, 0, var(--lift-shadow))
            `;
        });

        // Reset transform on mouse leave
        card.addEventListener('mouseleave', () => {
            inner.style.transform = `rotateX(0deg) rotateY(0deg) scale3d(1, 1, 1)`;
            inner.style.boxShadow = `none`;
        });
    });


    // 4. Parallax Background Orbs
    // (only shown when WebGL is unavailable and the particle layer can't run)
    const orbs = hasParticles || reducedMotion ? [] : document.querySelectorAll('.orb');
    
    window.addEventListener('mousemove', (e) => {
        const mouseX = e.clientX / window.innerWidth - 0.5;
        const mouseY = e.clientY / window.innerHeight - 0.5;

        orbs.forEach((orb, index) => {
            const speed = (index + 1) * 30;
            const x = mouseX * speed;
            const y = mouseY * speed;
            
            // Using transform translate instead of left/top for better performance
            orb.style.transform = `translate(${x}px, ${y}px)`;
        });
    });

    // 5. Mobile Menu Toggle
    const mobileMenuBtn = document.querySelector('.mobile-menu-btn');
    const navLinks = document.querySelector('.nav-links');
    
    if (mobileMenuBtn && navLinks) {
        mobileMenuBtn.addEventListener('click', () => {
            navLinks.classList.toggle('active');
            mobileMenuBtn.setAttribute('aria-expanded', navLinks.classList.contains('active'));
            const icon = mobileMenuBtn.querySelector('i');
            if (navLinks.classList.contains('active')) {
                icon.classList.remove('fa-bars');
                icon.classList.add('fa-xmark');
            } else {
                icon.classList.remove('fa-xmark');
                icon.classList.add('fa-bars');
            }
        });

        // Close menu when clicking a link
        const links = navLinks.querySelectorAll('a');
        links.forEach(link => {
            link.addEventListener('click', () => {
                navLinks.classList.remove('active');
                mobileMenuBtn.setAttribute('aria-expanded', 'false');
                const icon = mobileMenuBtn.querySelector('i');
                if (icon) {
                    icon.classList.remove('fa-xmark');
                    icon.classList.add('fa-bars');
                }
            });
        });
    }

    // 6. Category Filtering
    const filterBtns = document.querySelectorAll('.filter-btn');
    const workItems = document.querySelectorAll('.work-row');

    if (filterBtns.length > 0 && workItems.length > 0) {
        filterBtns.forEach(btn => {
            btn.addEventListener('click', () => {
                // Remove active class from all buttons
                filterBtns.forEach(b => b.classList.remove('active'));
                // Add active class to clicked button
                btn.classList.add('active');

                const filterValue = btn.getAttribute('data-filter');

                workItems.forEach(item => {
                    if (filterValue === 'all') {
                        item.style.display = 'flex';
                        // Re-trigger animation if needed
                        item.classList.remove('active');
                        setTimeout(() => item.classList.add('active'), 10);
                    } else {
                        if (item.getAttribute('data-category') === filterValue) {
                            item.style.display = 'flex';
                            item.classList.remove('active');
                            setTimeout(() => item.classList.add('active'), 10);
                        } else {
                            item.style.display = 'none';
                        }
                    }
                });
            });
        });
    }

    // 7. Magnetic Buttons
    if (canTilt) {
        document.querySelectorAll('.btn-primary, .btn-glow').forEach(btn => {
            btn.addEventListener('mousemove', (e) => {
                const rect = btn.getBoundingClientRect();
                const x = e.clientX - rect.left - rect.width / 2;
                const y = e.clientY - rect.top - rect.height / 2;
                btn.style.translate = `${x * 0.18}px ${y * 0.28}px`;
            });
            btn.addEventListener('mouseleave', () => { btn.style.translate = ''; });
        });
    }

    // 8. Keyboard access for cards that open the lightbox
    document.querySelectorAll('.cert-card[role="button"]').forEach(card => {
        card.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                card.click();
            }
        });
    });

    // 9. Constellation timeline: one star's note open at a time
    const stars = document.querySelectorAll('.star');
    const openStar = (star) => {
        stars.forEach(s => s.classList.toggle('open', s === star));
        const index = String([...stars].indexOf(star));
        document.querySelectorAll('.web[data-star]').forEach(w => w.classList.toggle('lit', w.dataset.star === index));
    };

    stars.forEach(star => {
        const btn = star.querySelector('.star-btn');
        star.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') openStar(star); });
        star.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') openStar(null); });
        btn.addEventListener('focus', () => openStar(star));
        btn.addEventListener('blur', () => { if (star.classList.contains('open')) openStar(null); });
        btn.addEventListener('click', () => openStar(star));
    });

    if (stars.length) {
        document.addEventListener('click', (e) => { if (!e.target.closest('.star')) openStar(null); });
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape') openStar(null); });
    }
});
