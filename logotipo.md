<div class="logo">
    <img src="logo-quimica.png" alt="Logo Química BGS" class="logo-image">
    QUÍMICA BGS
</div>

.logo {
    display: flex;
    align-items: center;
    gap: 12px;
    font-size: 1.5rem;
    font-weight: 700;
    letter-spacing: 3px;
    color: #fff;
}

.logo-image {
    width: 54px;
    height: 54px;
    flex: 0 0 54px;
    object-fit: cover;
    display: block;
    border-radius: 22%;
}

/* Celulares */
@media (max-width: 640px) {
    .logo-image {
        width: 46px;
        height: 46px;
        flex-basis: 46px;
    }
}

@media (max-width: 420px) {
    .logo-image {
        width: 40px;
        height: 40px;
        flex-basis: 40px;
    }
}